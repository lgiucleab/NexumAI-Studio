/** Worktree chats created in the background: progress, queueing, cancel, retry and keeping the focus. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { CreationProgress, GitStatus, Session } from '../lib/api'
import { errorToasts } from '../test/toasts'
import { allTabs, layoutOf, type TabContent } from './layout'

/** Fake backend: replies per command, and the calls made. */
let impl: Record<string, (...a: unknown[]) => unknown> = {}
const calls: Record<string, unknown[][]> = {}
vi.mock('../lib/api', () =>
  Object.fromEntries(
    [
      'sessionsCreate',
      'sessionsCreateWorktree',
      'sessionsCreateCancel',
      'sessionsDelete',
      'sessionsSend',
      'sessionsSetOptions',
      'sessionsList',
      'layoutsSave',
      'hooksSetupPlan',
      'hooksRunSetup',
      'projectsRemove'
    ].map((name) => [
      name,
      async (...args: unknown[]) => {
        ;(calls[name] ??= []).push(args)
        return impl[name]?.(...args)
      }
    ])
  )
)
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage: (p: unknown) => void = () => {}
  }
}))
vi.mock('../features/terminals/registry', () => ({
  terminals: {
    start: async (_: string, open: (c: number, r: number, ch: unknown) => Promise<string>) =>
      void (await open(80, 24, {})),
    isRunning: () => false,
    subscribe: () => () => {}
  }
}))

const { useApp, initialState, focusedContent } = await import('./app')
const { useCreating } = await import('./creating')
const { useHooks } = await import('./hooks')
const { account, project, session } = await import('../features/panes/testing')

const app = () => useApp.getState()
const creating = () => Object.values(useCreating.getState().list)
const flush = () => new Promise((r) => setTimeout(r, 0))
const other: TabContent = { kind: 'session', id: 's1', view: 'chat' }
const made = session('new', { worktreePath: '/wt/new', branch: 'nexum/new' })

/** The pending `sessions_create_worktree` calls, answered by hand. */
let git: { resolve: (s: Session) => void; reject: (e: unknown) => void }[] = []
/** Reports progress on the nth creation's channel. */
const report = (p: CreationProgress, n = 0) =>
  (calls.sessionsCreateWorktree[n][2] as { onmessage: (p: CreationProgress) => void }).onmessage(p)
/** Sends `text` from the draft. */
const send = (text: string, attachments: { path: string }[] = []) =>
  app().send({ draftProjectId: 'p1' }, text, attachments)

beforeEach(async () => {
  for (const k of Object.keys(calls)) {
    delete calls[k]
  }
  git = []
  impl = {
    sessionsCreateWorktree: () =>
      new Promise((resolve, reject) => void git.push({ resolve, reject })),
    sessionsList: () => app().sessions.p1 ?? []
  }
  useHooks.setState({ setup: {}, pending: {}, trust: null, views: {} })
  useCreating.setState({ list: {}, composers: {} })
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    projects: [project],
    accounts: [account],
    sessions: { p1: [session('s1')] },
    events: { s1: [] },
    git: { 'p:p1': { hasCommits: true } as GitStatus },
    layouts: { p1: layoutOf({ kind: 'draft', projectId: 'p1' }, other) },
    draft: { ...initialState.draft, accountId: 'a1', useWorktree: true }
  })
})

test('sending returns at once and the draft tab shows the creation', async () => {
  expect(await send('Add rate limiting\nplease')).toBe(true)
  const [c] = creating()
  expect(c.request).toMatchObject({ title: 'Add rate limiting', useWorktree: true })
  expect(focusedContent(app())).toEqual({ kind: 'creating', id: c.id })
  report({ step: 'worktree', percent: 42 })
  expect(creating()[0]).toMatchObject({ step: 'worktree', percent: 42, error: null })
  expect(calls.sessionsSend).toBeUndefined()
})

test('a finished creation becomes the chat, and every message goes out in order', async () => {
  await send('one', [{ path: '/a.png' }])
  useCreating.getState().queue(creating()[0].id, { text: 'two', attachments: [] })
  git[0].resolve(made)
  await flush()
  expect(creating()).toEqual([])
  expect(focusedContent(app())).toEqual({ kind: 'session', id: 'new', view: 'chat' })
  expect(calls.sessionsSend.map((c) => c.slice(0, 3))).toEqual([
    ['new', 'one', [{ path: '/a.png' }]],
    ['new', 'two', []]
  ])
})

test('finishing while the user is elsewhere moves nothing', async () => {
  impl.hooksSetupPlan = () => ({
    plan: { script: 'x', fileScript: null, hash: 'h' },
    trusted: true,
    changed: false,
    policy: 'run',
    wait: false,
    fileName: null
  })
  await send('one')
  await app().open(other)
  useApp.setState({ screen: 'tasks' as never })
  git[0].resolve(made)
  await flush()
  expect(focusedContent(app())).toEqual(other)
  expect(app().screen).toBe('tasks')
  expect(allTabs(app().layouts.p1)).toEqual([
    { kind: 'session', id: 'new', view: 'chat' },
    { kind: 'setup', id: 'new' },
    other
  ])
  expect(calls.sessionsSend).toHaveLength(1)
})

test('a project that waits for setup holds every queued message', async () => {
  impl.hooksSetupPlan = () => ({
    plan: { script: 'x', fileScript: null, hash: 'h' },
    trusted: true,
    changed: false,
    policy: 'run',
    wait: true,
    fileName: null
  })
  await send('one')
  useCreating.getState().queue(creating()[0].id, { text: 'two', attachments: [] })
  git[0].resolve(made)
  await flush()
  expect(calls.sessionsSend).toBeUndefined()
  await useHooks.getState().startAnyway('new')
  expect(calls.sessionsSend.map((c) => c[1])).toEqual(['one', 'two'])
})

test('cancel stops git and gives every message back to the draft', async () => {
  await send('one', [{ path: '/a.png' }])
  const { id } = creating()[0]
  useCreating.getState().queue(id, { text: 'two', attachments: [] })
  useCreating.getState().typed(id, { text: 'half a thou', attachments: [] })
  useCreating.getState().cancel(id)
  expect(calls.sessionsCreateCancel).toEqual([[id]])
  expect(creating()).toEqual([])
  expect(focusedContent(app())).toEqual({ kind: 'draft', projectId: 'p1' })
  expect(app().prefill.p1).toBe('one\n\ntwo\n\nhalf a thou')
  expect(app().prefillFiles.p1).toEqual(['/a.png'])
  git[0].reject({ code: 'task.stopped', message: '' })
  await flush()
  expect(errorToasts()).toEqual([])
})

test('a cancel that came too late removes the finished chat again', async () => {
  await send('one')
  useCreating.getState().cancel(creating()[0].id)
  git[0].resolve(made)
  await flush()
  expect(calls.sessionsDelete).toEqual([['new', true, { runArchive: false, approvedOnce: null }]])
  expect(app().sessions.p1.map((s) => s.id)).toEqual(['s1'])
  expect(calls.sessionsSend).toBeUndefined()
})

test('a failure stays on the creation; Retry runs the same request, with options changed since', async () => {
  await send('one')
  const { id } = creating()[0]
  git[0].reject({ code: 'git.failed', message: 'fatal: No space left on device' })
  await flush()
  expect(creating()[0].error).toEqual({
    code: 'git.failed',
    message: 'fatal: No space left on device'
  })
  expect(errorToasts()).toEqual([])
  useCreating.getState().setOptions(id, { model: 'opus' })
  useCreating.getState().retry(id)
  expect(creating()[0].error).toBeNull()
  await flush()
  expect(calls.sessionsCreateWorktree[1][0]).toMatchObject({ title: 'one', model: 'opus' })
  git[1].resolve(made)
  await flush()
  // The retry was made with the option: nothing to change afterwards.
  expect(calls.sessionsSetOptions).toBeUndefined()
  expect(calls.sessionsSend).toHaveLength(1)
})

test('options changed while git works reach the chat before its first message', async () => {
  await send('one')
  useCreating.getState().setOptions(creating()[0].id, { effort: 'high' })
  let atOptions = -1
  impl.sessionsSetOptions = () => void (atOptions = calls.sessionsSend?.length ?? 0)
  git[0].resolve(made)
  await flush()
  expect(calls.sessionsSetOptions[0][0]).toBe('new')
  expect(atOptions).toBe(0)
  expect(calls.sessionsSend).toHaveLength(1)
})

test('messages that could not be sent go back to the chat they were for', async () => {
  impl.sessionsSend = () => Promise.reject({ code: 'cli.missing', message: '' })
  await send('one')
  useCreating.getState().queue(creating()[0].id, { text: 'two', attachments: [] })
  git[0].resolve(made)
  await flush()
  expect(calls.sessionsSend).toHaveLength(1)
  expect(app().prefill.new).toBe('one\n\ntwo')
})

test('text typed but not sent follows the chat', async () => {
  await send('one')
  useCreating.getState().typed(creating()[0].id, { text: 'next', attachments: [] })
  const { id } = creating()[0]
  git[0].resolve(made)
  await flush()
  expect(useCreating.getState().composers.new).toBe(id)
  expect(app().prefill.new).toBe('next')
})

test('closing the tab keeps the creation going; its row opens it again', async () => {
  await send('one')
  const { id } = creating()[0]
  app().closeTab(`creating:${id}`)
  expect(creating()).toHaveLength(1)
  await app().open({ kind: 'creating', id })
  expect(focusedContent(app())).toEqual({ kind: 'creating', id })
  app().closeTab(`creating:${id}`)
  git[0].resolve(made)
  await flush()
  // The chat is in the sidebar, without a tab of its own.
  expect(app().sessions.p1.map((s) => s.id)).toEqual(['s1', 'new'])
  expect(focusedContent(app())).toEqual(other)
  expect(calls.sessionsSend).toHaveLength(1)
})

test('removing the project stops its creations', async () => {
  await send('one')
  const { id } = creating()[0]
  await app().removeProject('p1')
  expect(calls.sessionsCreateCancel).toEqual([[id]])
  expect(creating()).toEqual([])
})

test('a list read before the chat existed does not drop it', async () => {
  const lists: ((l: Session[]) => void)[] = []
  impl.sessionsList = () => new Promise((resolve) => void lists.push(resolve))
  await send('one')
  // Any refresh of the sidebar, asked for before the chat is stored and answered after.
  impl.sessionsSend = () => Promise.reject({ code: 'cli.missing', message: '' })
  void app().send({ sessionId: 's1' }, 'hi')
  await flush()
  expect(lists).toHaveLength(1)
  impl.sessionsSend = () => undefined
  git[0].resolve(made)
  await flush()
  lists[0]([session('s1')])
  await flush()
  expect(app().sessions.p1.map((s) => s.id)).toEqual(['s1', 'new'])
  lists[1]([session('s1'), made])
  await flush()
  expect(app().sessions.p1.map((s) => s.id)).toEqual(['s1', 'new'])
})
