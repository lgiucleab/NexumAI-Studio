/** Tests for the app store, with the backend API mocked. */
import { toast } from 'sonner'
import { errorToasts, successToasts } from '../test/toasts'
import { beforeEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import i18n from '../i18n'
import type {
  Account,
  AgentEvent,
  GitStatus,
  HostRow,
  Project,
  SavedCommand,
  Session,
  StoredLayout
} from '../lib/api'
import { allTabs, columns, groupOrder, layoutOf } from './layout'
import { parseLayout } from './layoutStorage'

/** Every API call made, by wrapper name. */
const calls: Record<string, unknown[][]> = {}
/** What each mocked wrapper does; plain functions so rejections stay ordinary promises. */
let impl: Record<string, (...args: unknown[]) => unknown> = {}
const NAMES = [
  'appStatus',
  'accountsList',
  'sshKnownAccounts',
  'accountsAdd',
  'accountsUpdate',
  'accountsRemove',
  'accountsStatus',
  'usageLatest',
  'projectsList',
  'projectsScratch',
  'sessionsMove',
  'projectsAdd',
  'projectsPickFolder',
  'sessionsList',
  'sessionsCreate',
  'sessionsMessages',
  'sessionsSend',
  'sessionsAnswerPermission',
  'sessionsStop',
  'sessionsSetOptions',
  'sessionsOpenCli',
  'sessionsCloseCli',
  'ptyOpenShell',
  'ptyKill',
  'terminalsKept',
  'commandsList',
  'commandsSave',
  'commandsRemove',
  'commandsRun',
  'layoutsGet',
  'layoutsSave',
  'gitStatus',
  'gitCounts',
  'scmCommit',
  'gitInit',
  'gitWriteMessage',
  'sessionsWriteTitle',
  'sessionsDeleteWorktree',
  'sessionsContinueHere',
  'sessionsHandOff',
  'sessionsSideContext',
  'sessionsOpenAsChat',
  'sessionsUpdate',
  'sessionsDelete',
  'projectsRemove',
  'projectsReorder',
  'sessionsFork',
  'sectionsList',
  'sectionsCreate',
  'sectionsRename',
  'sectionsDelete',
  'followUpsList',
  'sessionsCutOff',
  'sessionsBack',
  'draftsList',
  'sessionsCliBack',
  'followUpsPause',
  'followUpsSend',
  'queueList',
  'queueAdd',
  'queueRemove',
  'queueClaim',
  'notify',
  'reviewDiff',
  'reviewFiles',
  'reviewStart',
  'reviewLastReply',
  'reviewApply',
  'reviewFile',
  'gitMergeWorktree',
  'gitOpenPr',
  'gitWorktreeCounts',
  'gitMergeEnd',
  'conflictFile',
  'conflictResolve',
  'conflictRestart',
  'conflictMarkResolved',
  'teamsList',
  'teamCreate',
  'teamSendHandover',
  'teamDismissHandover',
  'telemetryTrack',
  'hooksSetupPlan',
  'hooksArchivePlan'
]
vi.mock('../lib/api', () =>
  Object.fromEntries(
    NAMES.map((name) => [
      name,
      async (...args: unknown[]) => {
        ;(calls[name] ??= []).push(args)
        return name in impl
          ? impl[name](...args)
          : [
                'followUpsList',
                'sessionsBack',
                'sessionsCutOff',
                'terminalsKept',
                'draftsList'
              ].includes(name)
            ? []
            : undefined
      }
    ])
  )
)
/** Channels the store created, newest last. */
const channels: { onmessage: (e: AgentEvent) => void }[] = []
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage: (e: AgentEvent) => void = () => {}
    constructor() {
      channels.push(this)
    }
  }
}))

/** Tauri event listeners the store registered, by event name. */
const listeners = new Map<string, (e: { payload: unknown }) => void>()
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (e: { payload: unknown }) => void) => {
    listeners.set(name, fn)
    return () => {}
  }
}))

/** The fake terminal registry: what started, what is live, and its subscriber. */
const term = {
  started: [] as string[],
  typed: [] as unknown[][],
  adopted: [] as [string, string][],
  /** What was shown over a program that started. */
  from: {} as Record<string, string>,
  killed: [] as string[],
  live: new Set<string>(),
  listener: (() => {}) as (key: string, running: boolean, code?: number | null) => void
}
vi.mock('../features/terminals/registry', () => ({
  terminals: {
    start: async (
      key: string,
      open: (c: number, r: number, ch: unknown) => Promise<string>,
      from?: { text: string }
    ) => {
      if (term.live.has(key)) {
        return
      }
      term.started.push(key)
      if (from) {
        term.from[key] = from.text
      }
      term.live.add(key)
      await open(80, 24, {})
    },
    kill: async (key: string) => {
      term.killed.push(key)
      term.live.delete(key)
    },
    adopt: async (key: string, from: { text: string }) => {
      term.adopted.push([key, from.text])
      term.live.add(key)
    },
    type: async (...args: unknown[]) => void term.typed.push(args),
    isRunning: (key: string) => term.live.has(key),
    subscribe: (fn: typeof term.listener) => {
      term.listener = fn
      return () => {}
    }
  }
}))

const {
  useApp,
  useAppQuiet,
  initialState,
  focusedContent,
  panelTarget,
  worktreeDefault,
  compareOpen,
  sideKey,
  shownSideChat,
  activeLayout,
  folderOf
} = await import('./app')
const { setChatPrefs } = await import('../lib/chat-prefs')
const { useCrashed } = await import('./restart')
const { useCreating } = await import('./creating')
const { agentTitles } = await import('../features/terminals/titles')
const { useHosts } = await import('./hosts')
const { useFloating } = await import('../features/floating/store')

/** Project `id`'s groups' tabs, in tree order. */
const groupsOf = (id: string) => {
  const l = useApp.getState().layouts[id]
  return groupOrder(l.root).map((g) => l.groups[g].tabs)
}

const account: Account = {
  id: 'a1',
  client: 'claude',
  name: 'Work',
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
}
const project: Project = { id: 'p1', name: 'nexum', path: '/p', createdAt: 1 }
/** A stored session with overrides. */
const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  projectId: 'p1',
  accountId: 'a1',
  client: 'claude',
  title: id,
  model: null,
  mode: 'chat',
  worktreePath: null,
  branch: null,
  cliSessionId: null,
  status: 'stopped',
  createdAt: 1,
  effort: null,
  permissionMode: null,
  originDevice: null,
  handedTo: null,
  lastActivityAt: null,
  parentSessionId: null,
  pinned: false,
  unread: false,
  archivedAt: null,
  snoozedUntil: null,
  sectionId: null,
  nestParentId: null,
  outside: false,
  keepAwake: false,
  activityClearedAt: null,
  base: null,
  link: null,
  repos: [],
  ...extra
})
const delta = (text: string): AgentEvent => ({ type: 'text_delta', text })
/** Lets pending promise callbacks run. */
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  // Nexum in the background, so notifications go out.
  vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  for (const k of Object.keys(calls)) {
    delete calls[k]
  }
  channels.length = 0
  term.started = []
  term.typed = []
  term.killed = []
  term.live.clear()
  impl = {
    accountsList: () => [account],
    sshKnownAccounts: () => [],
    accountsStatus: () => ({ signedIn: true, method: 'claude.ai' }),
    usageLatest: () => null,
    projectsList: () => [project],
    sessionsList: () => [session('s1'), session('s2')],
    sessionsMessages: () => [],
    commandsList: () => [],
    layoutsGet: () => null,
    queueList: () => []
  }
  useApp.setState(initialState)
})

test('load fills accounts, projects and sessions', async () => {
  await useApp.getState().load()
  const s = useApp.getState()
  expect(s.ready).toBe('ok')
  expect(s.accounts).toEqual([account])
  expect(s.status.a1).toEqual({ signedIn: true, method: 'claude.ai' })
  expect(s.projects).toEqual([project])
  expect(s.sessions.p1.map((x) => x.id)).toEqual(['s1', 's2'])
})

test('load keeps the startup error and stops there', async () => {
  impl.appStatus = () => Promise.reject({ code: 'storage.key_unavailable', message: 'x' })
  await useApp.getState().load()
  expect(useApp.getState().ready).toEqual({ code: 'storage.key_unavailable', message: 'x' })
  expect(calls.accountsList).toBeUndefined()
})

test('events_for_background_session_stay_separate', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  await useApp.getState().open({ kind: 'session', id: 's2', view: 'chat' })
  channels[0].onmessage(delta('for A'))
  const s = useApp.getState()
  expect(s.events.s1.map((t) => t.event)).toEqual([delta('for A')])
  expect(s.events.s2).toEqual([])
})

test('send from a draft creates the session titled by the first line', async () => {
  await useApp.getState().load()
  impl.sessionsCreate = () => session('s3')
  await useApp.getState().open({ kind: 'draft', projectId: 'p1' })
  await useApp.getState().setOptions(null, { accountId: 'a1', model: 'opus' })
  expect(
    await useApp
      .getState()
      .send({ draftProjectId: 'p1' }, 'Fix the PATH bug\nwhen launched from Finder')
  ).toBe(true)
  expect(calls.sessionsCreate[0][0]).toEqual({
    projectId: 'p1',
    accountId: 'a1',
    client: 'claude',
    title: 'Fix the PATH bug',
    model: 'opus',
    effort: null,
    permissionMode: null,
    link: null,
    nestParentId: null,
    useWorktree: false
  })
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's3', view: 'chat' })
  expect(calls.sessionsSend[0].slice(0, 2)).toEqual([
    's3',
    'Fix the PATH bug\nwhen launched from Finder'
  ])
})

test('streamed text pieces in a row are kept as one event', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  const before = useApp.getState().events.s1
  channels[0].onmessage(delta('Hel'))
  channels[0].onmessage(delta('lo'))
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: null,
    is_error: false,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  channels[0].onmessage(delta('again'))
  expect(useApp.getState().events.s1.map((t) => t.event)).toEqual([
    delta('Hello'),
    {
      type: 'turn_end',
      cost_usd: null,
      is_error: false,
      duration_ms: null,
      context_tokens: null,
      context_window: null
    },
    delta('again')
  ])
  // The earlier array is left as it was, so memoized views still see a change.
  expect(before).toEqual([])
})

test('send_during_running_turn_appends_in_order', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'one')
  channels[0].onmessage({ type: 'user_message', text: 'one', attachments: [] })
  channels[0].onmessage(delta('a'))
  await useApp.getState().send({ sessionId: 's1' }, 'two')
  channels[1].onmessage({ type: 'user_message', text: 'two', attachments: [] })
  channels[0].onmessage(delta('b'))
  expect(useApp.getState().events.s1.map((t) => t.event)).toEqual([
    { type: 'user_message', text: 'one', attachments: [] },
    delta('a'),
    { type: 'user_message', text: 'two', attachments: [] },
    delta('b')
  ])
})

test('a worktree chat gets the name, branch and start chosen in its project', async () => {
  const started = vi.spyOn(useCreating.getState(), 'start').mockReturnValue('c1')
  const worktree = { projectId: 'p1', name: '🚀 Launch', branch: '', base: 'refs/heads/dev' }
  const git = { branch: 'main', hasCommits: true } as GitStatus
  useApp.setState((s) => ({
    accounts: [account],
    git: { 'p:p1': git, 'p:p2': git },
    draft: { ...s.draft, accountId: 'a1', useWorktree: true, worktree }
  }))
  // Chosen for another project: this one gets its defaults.
  await useApp.getState().send({ draftProjectId: 'p2' }, 'Fix it')
  expect(started.mock.lastCall?.[0]).toMatchObject({ branch: 'nexum/fix-it', base: null })
  useApp.setState((s) => ({ draft: { ...s.draft, worktree } }))
  await useApp.getState().send({ draftProjectId: 'p1' }, 'Fix it')
  expect(started.mock.lastCall?.[0]).toMatchObject({
    title: '🚀 Launch',
    branch: 'nexum/rocket-launch',
    base: 'refs/heads/dev'
  })
  expect(useApp.getState().draft.worktree).toBeNull()
  started.mockRestore()
})

test('a linked issue names the chat and its branch, and its address goes with the message', async () => {
  const started = vi.spyOn(useCreating.getState(), 'start').mockReturnValue('c1')
  const url = 'https://github.com/o/r/issues/482'
  const link = { projectId: 'p1', url, title: 'Login fails' }
  useApp.setState((s) => ({
    accounts: [account],
    git: { 'p:p1': { branch: 'main', hasCommits: true } as GitStatus },
    draft: { ...s.draft, accountId: 'a1', useWorktree: true, link }
  }))
  await useApp.getState().send({ draftProjectId: 'p1' }, 'Fix this')
  const [request, , first] = started.mock.lastCall!
  expect(request).toMatchObject({
    title: 'Login fails',
    branch: 'nexum/482-login-fails',
    link: url
  })
  expect(first.text).toBe(`Fix this\n\n${url}`)
  expect(useApp.getState().draft.link).toBeNull()

  // No title: the message names the chat, and the number still starts the branch.
  useApp.setState((s) => ({ draft: { ...s.draft, link: { ...link, title: null } } }))
  await useApp.getState().send({ draftProjectId: 'p1' }, 'Fix this')
  expect(started.mock.lastCall?.[0]).toMatchObject({
    title: 'Fix this',
    branch: 'nexum/482-fix-this'
  })
  started.mockRestore()
})

test('a child chat starts from its parent’s branch, nested under it', async () => {
  const started = vi.spyOn(useCreating.getState(), 'start').mockReturnValue('c1')
  useApp.setState((s) => ({
    accounts: [account],
    git: { 'p:p1': { branch: 'main', hasCommits: true } as GitStatus },
    sessions: { p1: [session('s9', { branch: 'nexum/parent' })] },
    draft: { ...s.draft, accountId: 'a1' }
  }))
  await useApp.getState().newChildChat('s9')
  expect(useApp.getState().draft.parent).toEqual({ projectId: 'p1', sessionId: 's9' })
  await useApp.getState().send({ draftProjectId: 'p1' }, 'Payment form')
  expect(started.mock.lastCall?.[0]).toMatchObject({
    nestParentId: 's9',
    base: 'refs/heads/nexum/parent',
    branch: 'nexum/payment-form',
    useWorktree: true
  })
  expect(useApp.getState().draft.parent).toBeNull()

  await useApp.getState().newChildChat('s9')
  useApp.getState().detachDraft()
  expect(useApp.getState().draft).toMatchObject({ parent: null, worktree: null, useWorktree: null })
  started.mockRestore()
})

test('failed_send_shows_error_and_keeps_draft', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  impl.sessionsSend = () => Promise.reject({ code: 'cli.missing', message: 'no claude' })
  expect(await useApp.getState().send({ sessionId: 's1' }, 'hi')).toBe(false)
  expect(errorToasts()).toEqual(['cli.missing'])
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'chat' })
})

test('turn_end refreshes sessions and account usage', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  const before = { sessions: calls.sessionsList.length, usage: calls.usageLatest.length }
  impl.sessionsList = () => [session('s1', { status: 'idle' }), session('s2')]
  impl.usageLatest = () => ({ ts: 1, status: null, usage: {}, costUsd: 0.04 })
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: 0.04,
    is_error: false,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  await flush()
  expect(calls.sessionsList.length).toBe(before.sessions + 1)
  expect(calls.usageLatest.length).toBe(before.usage + 1)
  expect(useApp.getState().sessions.p1[0].status).toBe('idle')
  expect(useApp.getState().usage.a1?.costUsd).toBe(0.04)
})

test('a chat still called after its first message gets a written title, once', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  const say = (text: string) =>
    channels[0].onmessage({ type: 'user_message', text, attachments: [] })
  const end = async (is_error: boolean) => {
    channels[0].onmessage({
      type: 'turn_end',
      cost_usd: null,
      is_error,
      duration_ms: null,
      context_tokens: null,
      context_window: null
    })
    await flush()
  }
  const named = (title: string) =>
    useApp.setState((s) => ({
      sessions: { p1: s.sessions.p1.map((x) => (x.id === 's1' ? { ...x, title } : x)) }
    }))
  impl.sessionsList = () => useApp.getState().sessions.p1
  useApp.setState({ events: {} })
  say('Fix the login\nIt fails')
  // Named by the user, then failed: no title.
  named('Mine')
  await end(false)
  named('Fix the login')
  await end(true)
  expect(calls.sessionsWriteTitle).toBeUndefined()
  await end(false)
  expect(calls.sessionsWriteTitle).toEqual([['s1']])
  // Off, and later in the chat: none either.
  setChatPrefs({ writeTitles: false })
  await end(false)
  setChatPrefs({ writeTitles: true })
  say('And this')
  await end(false)
  expect(calls.sessionsWriteTitle).toHaveLength(1)
})

test('history is loaded once per session', async () => {
  await useApp.getState().load()
  impl.sessionsMessages = () => [
    {
      seq: 1,
      role: 'user',
      event: { type: 'user_message', text: 'old', attachments: [] },
      createdAt: 5
    }
  ]
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().open({ kind: 'session', id: 's2', view: 'chat' })
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  expect(calls.sessionsMessages.map((c) => c[0])).toEqual(['s1', 's2'])
  expect(useApp.getState().events.s1).toEqual([
    { event: { type: 'user_message', text: 'old', attachments: [] }, at: 5 }
  ])
})

test('adding a project says so (Orca: "Project added")', async () => {
  await useApp.getState().load()
  impl.projectsPickFolder = () => '/q'
  impl.projectsAdd = () => ({ ...project, id: 'p2', path: '/q' })
  await useApp.getState().addProject()
  expect(successToasts()).toContain(i18n.t('toast.projectAdded'))
})

test('addProject does nothing when the picker is cancelled', async () => {
  await useApp.getState().load()
  impl.projectsPickFolder = () => null
  await useApp.getState().addProject()
  expect(calls.projectsAdd).toBeUndefined()
  expect(errorToasts()).toEqual([])
})

test('removing an account in use shows the error and keeps it', async () => {
  await useApp.getState().load()
  impl.accountsRemove = () => Promise.reject({ code: 'account.in_use', message: 'x' })
  await useApp.getState().removeAccount('a1')
  expect(errorToasts()).toEqual(['account.in_use'])
  expect(useApp.getState().accounts).toEqual([account])
})

test('selecting a session twice while its history loads keeps one copy', async () => {
  await useApp.getState().load()
  impl.sessionsMessages = () => [
    {
      seq: 1,
      role: 'user',
      event: { type: 'user_message', text: 'old', attachments: [] },
      createdAt: 5
    }
  ]
  await Promise.all([
    useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' }),
    useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  ])
  expect(useApp.getState().events.s1).toHaveLength(1)
})

test('a failed send re-reads the session so it does not look running', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  const before = calls.sessionsList.length
  impl.sessionsSend = () => Promise.reject({ code: 'cli.missing', message: 'no claude' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  expect(calls.sessionsList.length).toBe(before + 1)
})

test('opening a session from another project switches the active project', async () => {
  const other: Project = { id: 'p2', name: 'site', path: '/q', createdAt: 2 }
  impl.projectsList = () => [project, other]
  impl.sessionsList = (projectId) =>
    projectId === 'p2' ? [session('s9', { projectId: 'p2' })] : [session('s1')]
  await useApp.getState().load()
  expect(useApp.getState().activeProject).toBe('p1')
  await useApp.getState().open({ kind: 'session', id: 's9', view: 'chat' })
  const s = useApp.getState()
  expect(s.activeProject).toBe('p2')
  expect(allTabs(s.layouts.p2)).toEqual([{ kind: 'session', id: 's9', view: 'chat' }])
  expect(s.layouts.p1 ? allTabs(s.layouts.p1) : []).toEqual([])
})

test('cli_exit_returns_pane_to_chat', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().openCli('s1')
  expect(term.started).toEqual(['cli:s1'])
  expect(calls.sessionsOpenCli[0][0]).toBe('s1')
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'cli' })
  const before = calls.sessionsList.length
  term.listener('cli:s1', false)
  await flush()
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'chat' })
  expect(calls.sessionsList.length).toBe(before + 1)
})

test('runCommand starts once and opens the pane', async () => {
  impl.commandsList = () => [
    {
      id: 'c1',
      projectId: 'p1',
      label: '',
      agent: null,
      appendEnter: true,
      command: 'bun run dev',
      createdAt: 1
    }
  ]
  await useApp.getState().load()
  await useApp.getState().runCommand('c1')
  await useApp.getState().runCommand('c1')
  expect(term.started).toEqual(['command:c1'])
  expect(calls.commandsRun).toHaveLength(1)
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'command', id: 'c1' })
  expect(useApp.getState().running['command:c1']).toBeUndefined() // only the registry's events set it
  term.listener('command:c1', true)
  expect(useApp.getState().running['command:c1']).toBe(true)
})

/** A terminal that went on while the app was closed, shown by `tab`. */
const keptTerminal = (id: string, tab: object) => ({
  id,
  tab: JSON.stringify(tab),
  text: `${id} was here`,
  lost: false,
  cols: 80,
  rows: 24
})

test('terminals that went on without the app are back where they were', async () => {
  term.adopted = []
  await useApp.getState().load()
  await useApp.getState().openTerminal('p1', { sessionId: 's1' })
  const { id } = useApp.getState().terminalsByProject.p1[0]
  // What it says about its tab when it starts is what comes back.
  const said = JSON.parse(calls.ptyOpenShell?.[0]?.[5] as string) as object
  const saved = calls.layoutsSave?.at(-1)?.[0]
  useApp.setState(initialState)
  term.live.clear()

  impl.layoutsGet = () => saved
  impl.commandsList = (p) => (p === 'p1' ? [quick({ id: 'c1', projectId: 'p1' })] : [])
  impl.terminalsKept = () => [
    keptTerminal('pty-1', said),
    keptTerminal('pty-2', { kind: 'command', projectId: 'p1', id: 'c1' }),
    keptTerminal('pty-3', { kind: 'command', projectId: 'p1', id: 'gone' }),
    keptTerminal('pty-4', { kind: 'terminal', projectId: 'gone', id: 't' }),
    keptTerminal('pty-5', { kind: 'floating', id: 'f', n: 2 }),
    { ...keptTerminal('pty-6', {}), tab: 'not json' },
    keptTerminal('pty-7', { kind: 'cli', projectId: 'p1', id: 's1' }),
    keptTerminal('pty-8', { kind: 'cli', projectId: 'p1', id: 'gone' })
  ]
  await useApp.getState().load()
  expect(calls.terminalsKept?.at(-1)).toEqual([true, null])
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'terminal', id })
  expect(useApp.getState().terminalsByProject.p1).toEqual([{ id, session: 's1' }])
  // One whose tab was lost gets one.
  expect(groupsOf('p1').flat()).toContainEqual({ kind: 'command', id: 'c1' })
  expect(term.adopted).toEqual([
    [`terminal:${id}`, 'pty-1 was here'],
    ['command:c1', 'pty-2 was here'],
    ['floating:f', 'pty-5 was here'],
    ['cli:s1', 'pty-7 was here']
  ])
  expect(useFloating.getState().tabs).toEqual([{ id: 'f', n: 2 }])
  // Nothing shows these any more: they end.
  expect(calls.ptyKill?.map(([x]) => x)).toEqual(['pty-3', 'pty-4', 'pty-6', 'pty-8'])
  // The chat can't send while its terminal is open.
  expect(calls.sessionsCliBack).toEqual([['s1', 'pty-7']])

  // A sync loads everything again: the terminals stay as they are.
  const asked = calls.terminalsKept?.length
  await useApp.getState().load()
  expect(calls.terminalsKept).toHaveLength(asked!)
  expect(groupsOf('p1').flat()).toContainEqual({ kind: 'terminal', id })
  expect(term.adopted).toHaveLength(4)
})

test('after the computer restarted, terminals show their last text over a new shell', async () => {
  term.adopted = []
  impl.terminalsKept = () =>
    [
      keptTerminal('lost-1', { kind: 'terminal', projectId: 'p1', id: 't1', session: 's1' }),
      keptTerminal('lost-2', { kind: 'floating', id: 'f1', n: 1 }),
      keptTerminal('lost-3', { kind: 'cli', projectId: 'p1', id: 's1' })
    ].map((t) => ({ ...t, lost: true }))
  await useApp.getState().load()
  await flush()
  expect(term.adopted).toEqual([])
  expect(term.from).toEqual({
    'terminal:t1': 'lost-1 was here',
    'floating:f1': 'lost-2 was here'
  })
  // The same note as before, so that the background program knows whose text it was.
  const note = JSON.stringify({ kind: 'terminal', projectId: 'p1', id: 't1', session: 's1' })
  expect(calls.ptyOpenShell?.find(([target]) => target)).toEqual([
    { sessionId: 's1' },
    80,
    24,
    expect.anything(),
    true,
    note
  ])
  expect(calls.ptyKill?.map(([x]) => x)).toEqual(['lost-1', 'lost-2', 'lost-3'])
  // An agent's terminal is not started unasked: its chat offers Restart.
  expect(calls.sessionsCliBack ?? []).toEqual([])
  expect(useCrashed.getState().s1).toBe(true)
})

test('what went on at a host comes back once, when that is connected', async () => {
  term.adopted.length = 0
  await useApp.getState().load()
  const row = (state: 'on' | 'off') => ({ host: { id: 'h1' }, state, helper: 'on' }) as HostRow
  const connected = async () => {
    useHosts.setState({ list: [row('off')] })
    useHosts.setState({ list: [row('on')] })
    await new Promise((r) => setTimeout(r, 0))
  }
  impl.terminalsKept = () => null
  await connected()
  // The line dropped before it could answer: it is asked again.
  impl.terminalsKept = () => [
    keptTerminal('host-1', { kind: 'cli', projectId: 'p1', id: 's1' }),
    keptTerminal('host-2', { kind: 'cli', projectId: 'p1', id: 'gone' })
  ]
  await connected()
  await connected()
  expect(calls.terminalsKept?.filter(([, host]) => host === 'h1')).toHaveLength(2)
  expect(term.adopted).toEqual([['cli:s1', 'host-1 was here']])
  expect(calls.ptyKill?.map(([x]) => x)).toEqual(['host-2'])
  expect(calls.sessionsBack?.filter(([, host]) => host === 'h1')).toHaveLength(1)
})

/** A quick command with the fields a test does not care about. */
const quick = (p: Partial<SavedCommand>): SavedCommand => ({
  id: 'q1',
  projectId: null,
  label: 'Pull',
  command: 'git pull',
  agent: null,
  appendEnter: false,
  createdAt: 1,
  ...p
})

test("a command of every project is typed in a new terminal of the active one's", async () => {
  impl.commandsList = (project) => (project === null ? [quick({})] : [])
  await useApp.getState().load()
  await useApp.getState().runCommand('q1')
  const [shell] = useApp.getState().terminalsByProject.p1
  expect(shell.name).toBe('Pull')
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'terminal', id: shell.id })
  expect(term.typed).toEqual([[`terminal:${shell.id}`, 'git pull', false]])
  expect(calls.commandsRun).toBeUndefined()
})

test('an agent prompt opens a chat with that agent and leaves the draft alone', async () => {
  impl.commandsList = (project) =>
    project === null ? [quick({ agent: 'claude', command: 'Review it' })] : []
  impl.sessionsCreate = () => session('new')
  await useApp.getState().load()
  const draft = { ...useApp.getState().draft, accountId: null, model: 'other-cli-model' }
  useApp.setState({ draft })
  await useApp.getState().runCommand('q1')
  expect(calls.sessionsCreate[0][0]).toMatchObject({
    projectId: 'p1',
    client: 'claude',
    model: null,
    title: 'Review it'
  })
  expect(calls.sessionsSend[0].slice(0, 2)).toEqual(['new', 'Review it'])
  expect(useApp.getState().draft).toEqual(draft)
})

test('a saved command moves between its project and every project', async () => {
  const own = quick({ projectId: 'p1', appendEnter: true })
  impl.commandsList = (project) => (project === 'p1' ? [own] : [])
  await useApp.getState().load()
  impl.commandsSave = (id, input) => ({ ...own, ...(input as object), id })
  const { id: _i, createdAt: _c, ...input } = own
  await useApp.getState().saveCommand({ ...input, label: 'Fetch' }, 'q1')
  expect(useApp.getState().commands.p1[0].label).toBe('Fetch')
  await useApp.getState().saveCommand({ ...input, projectId: null }, 'q1')
  expect(useApp.getState().commands).toMatchObject({ p1: [], '': [{ id: 'q1' }] })
  // It has no tab of its own any more, so what ran in it ends.
  expect(term.killed).toEqual(['command:q1'])
})

test('every layout change is saved', async () => {
  impl.sessionsList = () => [session('s1'), session('s2')]
  await useApp.getState().load()
  const app = useApp.getState()
  await app.open({ kind: 'session', id: 's1', view: 'chat' })
  app.splitTab(
    { kind: 'session', id: 's2', view: 'chat' },
    activeLayout(useApp.getState()).focus,
    'right'
  )
  app.closeTab('session:s1')
  expect(calls.layoutsSave).toHaveLength(3)
  const saved = calls.layoutsSave[2][0] as StoredLayout
  expect(saved.kind).toBe('tabs')
  expect(allTabs(parseLayout(saved, { sessions: new Set(['s2']), commands: new Set() }))).toEqual([
    { kind: 'session', id: 's2', view: 'chat' }
  ])
})

test('openCli on a CLI that is still running shows it again', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().openCli('s1')
  useApp.getState().closeTab('session:s1')
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().openCli('s1')
  expect(calls.sessionsOpenCli).toHaveLength(1)
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'cli' })
})

test('a session whose CLI view still runs opens in the CLI view', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().openCli('s1')
  useApp.getState().closeTab('session:s1')
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'cli' })
  // Dragged in as a chat, it still comes as the CLI view.
  useApp.getState().closeTab('session:s1')
  useApp
    .getState()
    .moveTab({ kind: 'session', id: 's1', view: 'chat' }, activeLayout(useApp.getState()).focus, 0)
  expect(allTabs(useApp.getState().layouts.p1)).toEqual([
    { kind: 'session', id: 's1', view: 'cli' }
  ])
})

test("dropping another project's session is ignored", async () => {
  const other: Project = { id: 'p2', name: 'site', path: '/q', createdAt: 2 }
  impl.projectsList = () => [project, other]
  impl.sessionsList = (projectId) =>
    projectId === 'p2' ? [session('s9', { projectId: 'p2' })] : [session('s1')]
  await useApp.getState().load()
  useApp.getState().moveTab({ kind: 'session', id: 's9', view: 'chat' }, 'g0', 0)
  expect(allTabs(activeLayout(useApp.getState()))).toEqual([])
})

test('a drop that splits the area records how many panes are open, nothing else', async () => {
  impl.sessionsList = () => [session('s1'), session('s2')]
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  useApp
    .getState()
    .splitTab(
      { kind: 'session', id: 's2', view: 'chat' },
      activeLayout(useApp.getState()).focus,
      'right'
    )
  expect(Object.keys(useApp.getState().layouts.p1.groups)).toHaveLength(2)
  expect(calls.telemetryTrack).toEqual([[{ event: 'pane_split', properties: { panes: 2 } }]])
})

/** A git status with overrides. */
const status = (extra: Partial<GitStatus> = {}): GitStatus => ({
  branch: 'main',
  upstream: null,
  ahead: 0,
  behind: 0,
  hasCommits: true,
  files: [],
  merging: null,
  ...extra
})

test("turn_end refreshes the session's git status and project counts", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  impl.gitStatus = () =>
    status({ files: [{ path: 'a.rs', code: 'M', staged: false, unstaged: true }] })
  impl.gitCounts = () => ({ added: 3, removed: 1, untracked: 0 })
  delete calls.gitStatus
  delete calls.gitCounts
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: 0,
    is_error: false,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  await flush()
  expect(calls.gitStatus).toEqual([[{ sessionId: 's1' }]])
  expect(calls.gitCounts).toEqual([['p1']])
  expect(useApp.getState().git['s:s1']).toEqual(
    status({ files: [{ path: 'a.rs', code: 'M', staged: false, unstaged: true }] })
  )
  expect(useApp.getState().counts.p1).toEqual({ added: 3, removed: 1, untracked: 0 })
})

test('worktree is pre-selected only when another session is active in a repo with commits', async () => {
  await useApp.getState().load()
  const s = () => useApp.getState()
  useApp.setState({ git: { 'p:p1': status() } })
  expect(worktreeDefault(s(), 'p1')).toBe(false) // nothing else running
  useApp.setState({ sessions: { p1: [session('s1', { status: 'running' })] } })
  expect(worktreeDefault(s(), 'p1')).toBe(true)
  useApp.setState({ git: { 'p:p1': status({ hasCommits: false }) } })
  expect(worktreeDefault(s(), 'p1')).toBe(false) // no commit to branch from
  useApp.setState({ git: { 'p:p1': null } })
  expect(worktreeDefault(s(), 'p1')).toBe(false) // not a repository
  useApp.setState({
    git: { 'p:p1': status() },
    sessions: { p1: [session('s1')] },
    running: { 'cli:s1': true }
  })
  expect(worktreeDefault(s(), 'p1')).toBe(true) // a CLI view counts as active
  // The project's own choice decides instead, where a worktree can be made.
  useApp.setState({ projectPrefs: { p1: { chats: 'folder' } } })
  expect(worktreeDefault(s(), 'p1')).toBe(false)
  useApp.setState({ projectPrefs: { p1: { chats: 'copy' } }, running: {} })
  expect(worktreeDefault(s(), 'p1')).toBe(true)
  useApp.setState({ git: { 'p:p1': null } })
  expect(worktreeDefault(s(), 'p1')).toBe(false)
  useApp.setState({ projectPrefs: {} })
})

test('draft sends its explicit worktree choice over the default', async () => {
  await useApp.getState().load()
  impl.sessionsCreate = () => session('s3')
  useApp.setState({
    git: { 'p:p1': status() },
    sessions: { p1: [session('s1', { status: 'running' })] }
  })
  await useApp.getState().open({ kind: 'draft', projectId: 'p1' })
  await useApp.getState().setOptions(null, { accountId: 'a1', useWorktree: false })
  await useApp.getState().send({ draftProjectId: 'p1' }, 'go')
  expect((calls.sessionsCreate[0][0] as { useWorktree: boolean }).useWorktree).toBe(false)
})

test("commit failure keeps git's text for the panel and refreshes nothing else", async () => {
  const api = await import('../lib/api')
  await useApp.getState().load()
  impl.scmCommit = () => Promise.reject({ code: 'git.failed', message: 'hook rejected' })
  delete calls.gitStatus
  expect(
    await useApp
      .getState()
      .gitRun({ sessionId: 's1' }, () => api.scmCommit({ sessionId: 's1' }, 'feat: x', false))
  ).toBe(false)
  expect(useApp.getState().gitOutput['s:s1']).toEqual({
    code: 'git.failed',
    message: 'hook rejected'
  })
  expect(errorToasts()).toEqual([])
  expect(calls.gitStatus).toBeUndefined()
  // A later success clears it and refreshes.
  impl.scmCommit = () => undefined
  expect(
    await useApp
      .getState()
      .gitRun({ sessionId: 's1' }, () => api.scmCommit({ sessionId: 's1' }, 'feat: x', false))
  ).toBe(true)
  expect(useApp.getState().gitOutput['s:s1']).toBeUndefined()
  expect(calls.gitStatus).toEqual([[{ sessionId: 's1' }]])
})

test('panel follows the focused pane', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  expect(panelTarget(useApp.getState())).toEqual({ sessionId: 's1' })
  await useApp.getState().open({ kind: 'draft', projectId: 'p1' })
  expect(panelTarget(useApp.getState())).toEqual({ projectId: 'p1' })
  useApp.getState().closeTab('draft:p1')
  useApp.getState().closeTab('session:s1')
  expect(panelTarget(useApp.getState())).toEqual({ projectId: 'p1' })
  useApp.setState({ activeProject: null })
  expect(panelTarget(useApp.getState())).toBeNull()
})

test('a status error is not shown as not a repository', async () => {
  await useApp.getState().load()
  impl.gitStatus = () => Promise.reject({ code: 'git.missing', message: 'no git' })
  await useApp.getState().refreshGit({ projectId: 'p1' })
  expect(useApp.getState().git['p:p1']).toBeUndefined()
  expect(useApp.getState().gitOutput['p:p1']?.code).toBe('git.missing')
  // A later success clears the stale error.
  impl.gitStatus = () => status()
  await useApp.getState().refreshGit({ projectId: 'p1' })
  expect(useApp.getState().gitOutput['p:p1']).toBeUndefined()
})

test("refreshing a worktree session's git also reads its counts vs base", async () => {
  impl.sessionsList = () => [
    session('s1', { worktreePath: '/w/s1', branch: 'nexum/x' }),
    session('s2')
  ]
  impl.gitStatus = () => status()
  impl.gitWorktreeCounts = () => ({ added: 4, removed: 1, untracked: 2 })
  await useApp.getState().load()
  await useApp.getState().refreshGit({ sessionId: 's1' })
  expect(useApp.getState().counts['s:s1']).toEqual({ added: 4, removed: 1, untracked: 2 })
  // A session in the project folder has no counts of its own.
  await useApp.getState().refreshGit({ sessionId: 's2' })
  expect(calls.gitWorktreeCounts).toEqual([['s1']])
})

test('refreshAccount maps a null status to unknown and reads the usage of every CLI', async () => {
  const gemini: Account = { ...account, id: 'g1', client: 'gemini' }
  impl.accountsList = () => [gemini]
  impl.accountsStatus = () => null
  await useApp.getState().load()
  const before = calls.usageLatest?.length ?? 0
  await useApp.getState().refreshAccount('g1')
  expect(useApp.getState().status.g1).toBe('unknown')
  expect(calls.usageLatest?.length ?? 0).toBe(before + 1)
})

test('addAccount sends the chosen provider', async () => {
  impl.accountsAdd = (client, name) => ({ ...account, id: 'n1', client, name })
  const a = await useApp.getState().addAccount('codex', 'Work', '#fff', false)
  expect(calls.accountsAdd[0]).toEqual(['codex', 'Work', '#fff', false])
  expect(a?.client).toBe('codex')
})

test('screen switch', () => {
  expect(useApp.getState().screen).toBe('work')
  useApp.getState().setScreen('review')
  expect(useApp.getState().screen).toBe('review')
})

test('a missing CLI leaves the account status unknown without an error', async () => {
  impl.accountsStatus = () => Promise.reject({ code: 'cli.missing', message: '' })
  useApp.setState({ accounts: [{ ...account, client: 'codex' }] })
  await useApp.getState().refreshAccount('a1')
  expect(useApp.getState().status.a1).toBe('unknown')
  expect(errorToasts()).toEqual([])
})

/** A queued prompt in session `sessionId`. */
const queued = (sessionId: string) => ({
  id: 'q1',
  sessionId,
  prompt: 'add tests',
  runAfter: 0,
  window: 'five_hour' as const,
  originDevice: null,
  handedTo: null,
  lastActivityAt: null,
  createdAt: 0
})

test('sendQueued sends into the same chat, then drops the item and notifies', async () => {
  impl.queueClaim = () => true
  await useApp.getState().load()
  await useApp.getState().sendQueued(queued('s1'))
  expect(calls.sessionsSend?.[0]?.slice(0, 2)).toEqual(['s1', 'add tests'])
  expect(calls.queueRemove).toEqual([['q1']])
  expect(calls.notify).toHaveLength(1)
})

test('sendQueued does nothing when another device won the claim', async () => {
  impl.queueClaim = () => false
  await useApp.getState().load()
  await useApp.getState().sendQueued(queued('s1'))
  expect(calls.sessionsSend).toBeUndefined()
  expect(calls.queueRemove).toBeUndefined()
})

test("sendQueued continues another device's chat here, summary first", async () => {
  impl.sessionsList = () => [session('s1', { originDevice: 'd2' })]
  impl.queueClaim = () => true
  impl.sessionsContinueHere = () => ({ session: session('new'), text: 'summary' })
  await useApp.getState().load()
  await useApp.getState().sendQueued(queued('s1'))
  expect(calls.sessionsContinueHere).toEqual([['s1', 'a1']])
  expect(calls.sessionsSend?.[0]?.slice(0, 2)).toEqual(['new', 'summary\n\nadd tests'])
  expect(calls.queueRemove).toEqual([['q1']])
})

test('sendQueued twice at once sends the item once', async () => {
  impl.queueClaim = () => true
  await useApp.getState().load()
  await Promise.all([
    useApp.getState().sendQueued(queued('s1')),
    useApp.getState().sendQueued(queued('s1'))
  ])
  expect(calls.sessionsSend).toHaveLength(1)
})

test('a failed queued send waits before retrying, and reuses the chat it made', async () => {
  impl.sessionsList = () => [session('s1', { originDevice: 'd2' })]
  impl.queueClaim = () => true
  impl.sessionsContinueHere = () => ({ session: session('new'), text: 'summary' })
  impl.sessionsSend = () => Promise.reject({ code: 'x', message: 'limit' })
  await useApp.getState().load()
  await useApp.getState().sendQueued(queued('s1'))
  await useApp.getState().sendQueued(queued('s1'))
  expect(calls.sessionsSend).toHaveLength(1)
  // "Send now" retries at once, in the chat the first attempt made.
  await useApp.getState().sendQueued(queued('s1'), true)
  expect(calls.sessionsContinueHere).toHaveLength(1)
  expect(calls.sessionsSend?.[1]?.[0]).toBe('new')
})

test('queuing waits a minute past the reset', async () => {
  await useApp.getState().load()
  await useApp.getState().queuePrompt('s1', 'later', 'five_hour', 1_000_000)
  expect(calls.queueAdd).toEqual([['s1', 'later', 1_060_000, 'five_hour']])
})

test('a lost claim is remembered quietly and the runner leaves the item alone', async () => {
  impl.queueClaim = () => false
  await useApp.getState().load()
  await useApp.getState().sendQueued(queued('s1'))
  expect(useApp.getState().queueRetry.q1?.lost).toBe(true)
  await useApp.getState().sendQueued(queued('s1'))
  expect(calls.queueClaim).toHaveLength(1)
})

test("a claim that can't reach the server shows no error for the runner, but does for Send now", async () => {
  impl.queueClaim = () => Promise.reject({ code: 'sync.network', message: 'offline' })
  await useApp.getState().load()
  await useApp.getState().sendQueued(queued('s1'))
  expect(errorToasts()).toEqual([])
  await useApp.getState().sendQueued(queued('s1'), true)
  expect(errorToasts()).toEqual(['sync.network'])
})

/** A one-chunk diff of `path`. */
const fileDiff = (path: string, kept = false) => ({
  path,
  binary: false,
  untracked: false,
  hunks: [
    {
      header: '@@ -1 +1 @@',
      lines: [{ kind: '+', old: null, new: 1, text: 'x' }],
      kept,
      patch: 'P'
    }
  ]
})

test("openReview shows the review screen with the file's chunks", async () => {
  impl.reviewDiff = (_t: unknown, path: unknown) => fileDiff(path as string)
  await useApp.getState().load()
  await useApp.getState().openReview({ sessionId: 's1' }, 'src/a.rs')
  const s = useApp.getState()
  expect(s.screen).toBe('review')
  expect(s.review?.path).toBe('src/a.rs')
  expect(s.review?.diff?.hunks).toHaveLength(1)
  expect(calls.reviewDiff).toEqual([[{ sessionId: 's1' }, 'src/a.rs', undefined, false]])
})

test('a comparison lists what differs, reads it from there, and goes back', async () => {
  impl.reviewDiff = (_t: unknown, path: unknown) => fileDiff(path as string)
  impl.reviewStart = () => 'abc'
  impl.reviewLastReply = () => 'tree1'
  impl.reviewFiles = () => [
    { path: 'src/a.rs', code: 'M' },
    { path: 'src/b.rs', code: 'A' }
  ]
  await useApp.getState().load()
  await useApp.getState().openReview({ sessionId: 's1' }, 'src/b.rs')
  await useApp.getState().compareReview('start')
  const { review } = useApp.getState()
  expect(review?.compare).toMatchObject({ base: 'abc', name: null })
  expect(review?.path).toBe('src/b.rs')
  expect(calls.reviewDiff?.at(-1)).toEqual([{ sessionId: 's1' }, 'src/b.rs', 'abc', false])
  await useApp.getState().compareReview('reply')
  expect(calls.reviewLastReply?.at(-1)).toEqual([{ sessionId: 's1' }])
  expect(useApp.getState().review?.compare).toMatchObject({ base: 'tree1', reply: true })
  await useApp.getState().compareReview(null)
  expect(useApp.getState().review?.compare).toBeUndefined()
})

test('keeping a chunk applies its patch and reloads the file', async () => {
  impl.reviewDiff = (_t: unknown, path: unknown) => fileDiff(path as string)
  await useApp.getState().load()
  await useApp.getState().openReview({ sessionId: 's1' }, 'src/a.rs')
  impl.reviewDiff = (_t: unknown, path: unknown) => fileDiff(path as string, true)
  await useApp.getState().reviewChunk('P', 'keep')
  expect(calls.reviewApply).toEqual([[{ sessionId: 's1' }, 'P', 'keep']])
  expect(useApp.getState().review?.diff?.hunks[0].kept).toBe(true)
})

test('a reload shows what changed, and touches nothing when nothing did', async () => {
  impl.reviewDiff = (_t: unknown, path: unknown) => fileDiff(path as string)
  await useApp.getState().load()
  await useApp.getState().openReview({ sessionId: 's1' }, 'src/a.rs')
  const before = useApp.getState().review?.diff
  await useApp.getState().reloadReview()
  expect(useApp.getState().review?.diff).toBe(before)
  impl.reviewDiff = (_t: unknown, path: unknown) => fileDiff(path as string, true)
  await useApp.getState().reloadReview()
  expect(useApp.getState().review?.diff?.hunks[0].kept).toBe(true)
})

/** The project folder mid-merge, with one conflicted file. */
const conflicted = () =>
  status({
    merging: 'nexum/x',
    files: [{ path: 'a.txt', code: 'U', staged: true, unstaged: true }]
  })
const conflictFileOf = (path: string) => ({
  path,
  segments: [{ kind: 'conflict', ours: ['main'], base: ['b'], theirs: ['x'] }]
})

test('a worktree merge that stops on conflicts opens Review on the project folder', async () => {
  await useApp.getState().load()
  impl.gitMergeWorktree = () => true
  impl.gitStatus = conflicted
  impl.conflictFile = (_t: unknown, path: unknown) => conflictFileOf(path as string)
  await useApp.getState().mergeWorktree('s1')
  const s = useApp.getState()
  expect(calls.gitMergeWorktree).toEqual([['s1']])
  expect(s.screen).toBe('review')
  expect(s.review?.target).toEqual({ projectId: 'p1' })
  expect(s.review?.path).toBe('a.txt')
  expect(s.review?.conflict?.segments).toHaveLength(1)
  expect(calls.reviewDiff).toBeUndefined()
})

test('resolving a conflict and finishing the merge', async () => {
  await useApp.getState().load()
  impl.gitStatus = conflicted
  impl.conflictFile = (_t: unknown, path: unknown) => conflictFileOf(path as string)
  await useApp.getState().openReview({ projectId: 'p1' })
  await useApp.getState().resolveConflict(0, 'theirs')
  // The sides on screen go along, so a conflict that changed meanwhile is refused.
  expect(calls.conflictResolve).toEqual([
    [{ projectId: 'p1' }, 'a.txt', 0, [['main'], ['x']], 'theirs']
  ])
  await useApp.getState().markResolved()
  expect(calls.conflictMarkResolved).toEqual([[{ projectId: 'p1' }, 'a.txt']])
  await useApp.getState().endMerge({ projectId: 'p1' }, false)
  expect(calls.gitMergeEnd).toEqual([[{ projectId: 'p1' }, false]])
  expect(useApp.getState().screen).toBe('work')
})

test('opening a PR keeps its link for the session', async () => {
  await useApp.getState().load()
  impl.gitOpenPr = () => 'https://github.com/o/r/pull/7'
  await useApp.getState().openPr('s1')
  expect(useApp.getState().prUrls.s1).toBe('https://github.com/o/r/pull/7')
})

test('a second landing action while one runs for the session does nothing', async () => {
  await useApp.getState().load()
  let finish: (url: string) => void = () => {}
  impl.gitOpenPr = () => new Promise<string>((resolve) => (finish = resolve))
  const first = useApp.getState().openPr('s1')
  expect(useApp.getState().landing.s1).toBe('pr')
  await useApp.getState().openPr('s1')
  await useApp.getState().mergeWorktree('s1')
  finish('https://github.com/o/r/pull/7')
  await first
  expect(calls.gitOpenPr).toEqual([['s1']])
  expect(calls.gitMergeWorktree).toBeUndefined()
  expect(useApp.getState().landing.s1).toBeUndefined()
})

test('Review on a folder mid-merge starts on the first conflicted file', async () => {
  await useApp.getState().load()
  impl.gitStatus = () =>
    status({
      merging: 'nexum/x',
      files: [
        { path: 'clean.txt', code: 'A', staged: true, unstaged: false },
        { path: 'a.txt', code: 'U', staged: true, unstaged: true }
      ]
    })
  impl.conflictFile = (_t: unknown, path: unknown) => conflictFileOf(path as string)
  await useApp.getState().openReview({ projectId: 'p1' })
  expect(useApp.getState().review?.path).toBe('a.txt')
})

test('updateAccount saves the icon', async () => {
  await useApp.getState().load()
  await useApp.getState().updateAccount('a1', 'Work', '#d97757', '★')
  expect(calls.accountsUpdate).toEqual([['a1', 'Work', '#d97757', '★']])
  expect(useApp.getState().accounts[0].icon).toBe('★')
})

test('handOff opens the new chat with the summary and marks the old one', async () => {
  impl.sessionsHandOff = () => ({ session: session('new', { accountId: 'a2' }), text: 'summary' })
  await useApp.getState().load()
  impl.sessionsList = () => [session('s1', { handedTo: 'new' }), session('s2'), session('new')]
  await useApp.getState().handOff('s1', 'a2')
  const s = useApp.getState()
  expect(calls.sessionsHandOff).toEqual([['s1', 'a2']])
  expect(s.prefill.new).toBe('summary')
  expect(focusedContent(s)).toEqual({ kind: 'session', id: 'new', view: 'chat' })
  expect(s.sessions.p1.find((x) => x.id === 's1')?.handedTo).toBe('new')
  expect(s.continuing).toBeNull()
})

test('handOff with a model sets it on the new chat', async () => {
  impl.sessionsHandOff = () => ({ session: session('new', { accountId: 'a2' }), text: 'summary' })
  await useApp.getState().load()
  await useApp.getState().handOff('s1', 'a2', 'gpt-5.6')
  expect(calls.sessionsSetOptions?.at(-1)?.slice(0, 2)).toEqual(['new', 'gpt-5.6'])
})

test('forkSession opens the fork; only a chat without a Claude conversation is briefed', async () => {
  impl.sessionsList = () => [session('s1', { cliSessionId: 'c-1' }), session('s2')]
  impl.sessionsFork = () => session('f1', { title: 's1 (fork)' })
  impl.sessionsSideContext = () => 'summary'
  await useApp.getState().load()
  await useApp.getState().forkSession('s1')
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 'f1', view: 'chat' })
  expect(calls.sessionsSideContext).toBeUndefined()
  impl.sessionsFork = () => session('f2')
  await useApp.getState().forkSession('s2')
  expect(calls.sessionsSideContext).toEqual([['f2', 'a1']])
  expect(useApp.getState().prefill.f2).toBe('summary')
})

test('forkSession does not brief a copy the CLI made itself', async () => {
  impl.sessionsList = () => [session('s1', { client: 'codex', cliSessionId: 'c-1' })]
  impl.sessionsFork = () => session('f1', { client: 'codex', cliSessionId: 'c-2' })
  await useApp.getState().load()
  await useApp.getState().forkSession('s1')
  expect(calls.sessionsSideContext).toBeUndefined()
})

test('a fork from an answer ends before the next message and is not briefed', async () => {
  impl.sessionsList = () => [session('s1')]
  impl.sessionsFork = () => session('f1')
  await useApp.getState().load()
  await useApp.getState().forkSession('s1', [1, 'second'])
  expect(calls.sessionsFork.at(-1)).toEqual(['s1', false, [1, 'second']])
  expect(calls.sessionsSideContext).toBeUndefined()
})

test('a side question opens a side chat that knows the chat, up to the turn in progress', async () => {
  impl.sessionsList = () => [session('s1', { status: 'running' })]
  impl.sessionsFork = () => session('x1', { parentSessionId: 's1' })
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  const sent = (text: string, at: number) => ({
    event: { type: 'user_message' as const, text, attachments: [] },
    at
  })
  useApp.setState({ events: { s1: [sent('one', 1), sent('two', 2)] } })
  expect(await useApp.getState().askSide('s1', 'Why?\nReally', [])).toBe(true)
  expect(calls.sessionsFork.at(-1)).toEqual(['s1', false, [1, 'two'], 'Why?'])
  expect(calls.sessionsSend.at(-1)?.slice(0, 2)).toEqual(['x1', 'Why?\nReally'])
  const s = useApp.getState()
  expect(s.sideChats.s1).toBe('x1')
  expect(s.rightPanel).toBe(true)
  expect(activeTab()!.kind).toBe('sidechat')
})

test('Continue in terminal opens an exact copy in its CLI, and in chat in a chat', async () => {
  impl.sessionsList = () => [session('s1', { cliSessionId: 'c-1' })]
  impl.sessionsFork = () => session('f1')
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().continueIn('s1', 'cli')
  expect(calls.sessionsFork.at(-1)).toEqual(['s1', true])
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 'f1', view: 'cli' })
  impl.sessionsFork = () => session('f2')
  await useApp.getState().continueIn('f1', 'chat')
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 'f2', view: 'chat' })
  // The original's tab is still there.
  const tabs = Object.values(activeLayout(useApp.getState()).groups).flatMap((g) => g.tabs)
  expect(tabs).toContainEqual({ kind: 'session', id: 's1', view: 'chat' })
})

test('a copy the CLI cannot make opens nothing', async () => {
  impl.sessionsList = () => [session('s1')]
  impl.sessionsFork = () => Promise.reject({ code: 'session.no_copy', message: '' })
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().continueIn('s1', 'cli')
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'chat' })
})

test('what was said in the terminal shows in the chat once it closed, by hand or by itself', async () => {
  impl.sessionsList = () => [session('s1', { cliSessionId: 'c-1' })]
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  const types = () => useApp.getState().events.s1.map((e) => e.event.type)
  const stored = (text: string) => [
    { seq: 1, role: 'user', event: { type: 'user_message', text, attachments: [] }, createdAt: 5 }
  ]
  await useApp.getState().openCli('s1')
  expect(types()).toEqual(['cli_view'])
  impl.sessionsMessages = () => stored('said there')
  await useApp.getState().closeCli('s1')
  expect(types()).toEqual(['user_message'])
  await useApp.getState().openCli('s1')
  term.live.delete('cli:s1')
  term.listener('cli:s1', false, 0)
  await vi.waitFor(() => expect(types()).toEqual(['user_message']))
  expect(calls.sessionsCloseCli).toEqual([['s1'], ['s1']])
})

test('Restart agent closes the terminal and opens it again on the same chat', async () => {
  impl.sessionsList = () => [session('s1', { cliSessionId: 'c-1' })]
  await useApp.getState().load()
  await useApp.getState().openCli('s1')
  await useApp.getState().restartAgent('s1')
  expect(calls.sessionsCloseCli).toEqual([['s1']])
  expect(calls.sessionsOpenCli).toHaveLength(2)
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'cli' })
})

test('deleteSection reloads the sections and the chats it held', async () => {
  await useApp.getState().load()
  const before = calls.sessionsList.length
  await useApp.getState().deleteSection('p1', 'sec1')
  expect(calls.sectionsDelete).toEqual([['sec1']])
  expect(calls.sessionsList.length).toBe(before + 1)
})

test('a reply that ends out of sight marks the chat unread; opening it reads it', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  await useApp.getState().open({ kind: 'session', id: 's2', view: 'chat' })
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: null,
    is_error: false,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  await flush()
  expect(calls.sessionsUpdate).toEqual([['s1', { unread: true }]])
  impl.sessionsList = () => [session('s1', { unread: true }), session('s2')]
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  expect(calls.sessionsUpdate.at(-1)).toEqual(['s1', { unread: false }])
})

/** A turn that ended well. */
const ended: AgentEvent = {
  type: 'turn_end',
  cost_usd: null,
  is_error: false,
  duration_ms: null,
  context_tokens: null,
  context_window: null
}

test('a reply that ends while the user is in another app marks the open chat unread', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  channels[0].onmessage(ended)
  await flush()
  expect(calls.sessionsUpdate).toEqual([['s1', { unread: true }]])
  // Back in front, the chat on screen is read.
  useApp.setState({ sessions: { p1: [session('s1', { unread: true }), session('s2')] } })
  useApp.getState().readShown()
  expect(calls.sessionsUpdate).toHaveLength(1)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  useApp.setState({ screen: 'tasks' })
  useApp.getState().readShown()
  expect(calls.sessionsUpdate).toHaveLength(1)
  useApp.setState({ screen: 'work' })
  useApp.getState().readShown()
  expect(calls.sessionsUpdate.at(-1)).toEqual(['s1', { unread: false }])
})

test('an agent in a terminal: its state shows, an ask notifies, and an end out of sight is unread', async () => {
  await useApp.getState().load()
  agentTitles.heard('cli:s1', '⠂ Fix it')
  expect(useApp.getState().titles).toEqual({ 'cli:s1': 'working' })
  agentTitles.heard('cli:s1', '✋  Action Required')
  expect(calls.notify).toHaveLength(1)
  expect(calls.notify[0][0]).toContain('Permission needed')
  agentTitles.heard('cli:s1', '⠂ Fix it')
  agentTitles.heard('cli:s1', '✳ Fix it')
  await flush()
  expect(calls.sessionsUpdate).toEqual([['s1', { unread: true }]])
  // A finished reply is quiet unless the user turned it on.
  expect(calls.notify).toHaveLength(1)
  agentTitles.gone('cli:s1')
  expect(useApp.getState().titles).toEqual({})
})

test('in front, only a chat out of sight says it needs you, and its message opens it', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const corner = vi.spyOn(toast, 'message').mockReturnValue(1)
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  const ask = { type: 'permission_request', id: 'r1', tool: 'Bash', input: {} } as const
  vi.useFakeTimers()
  try {
    channels[0].onmessage(ask)
    await vi.advanceTimersByTimeAsync(2000)
    expect(corner).not.toHaveBeenCalled()
    await useApp.getState().open({ kind: 'session', id: 's2', view: 'chat' })
    channels[0].onmessage({ ...ask, id: 'r2' })
    await vi.advanceTimersByTimeAsync(2000)
  } finally {
    vi.useRealTimers()
  }
  expect(calls.notify).toBeUndefined()
  expect(corner).toHaveBeenCalledTimes(1)
  const { action } = corner.mock.calls[0][1] as unknown as { action: { onClick(): void } }
  action.onClick()
  await flush()
  expect(focusedContent(useApp.getState())).toMatchObject({ id: 's1' })
  corner.mockRestore()
})

test('a reply that ends in the chat on screen leaves it read', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: null,
    is_error: false,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  await flush()
  expect(calls.sessionsUpdate).toBeUndefined()
})

test('a worktree that could not be deleted says which, and can be deleted without its script', async () => {
  await useApp.getState().load()
  useApp.setState({ sessions: { p1: [session('s1', { branch: 'nexum/x', worktreePath: '/w' })] } })
  const shown = vi.spyOn(toast, 'error').mockReturnValue('')
  impl.sessionsDeleteWorktree = () => {
    expect(useApp.getState().deleting).toEqual({ s1: true })
    return Promise.reject({ code: 'hooks.archive_failed', message: 'exit 1' })
  }
  await useApp.getState().deleteWorktree('s1')
  expect(useApp.getState().deleting).toEqual({})
  const [title, options] = shown.mock.calls[0]
  expect(title).toContain('nexum/x')
  expect(options).toMatchObject({ description: 'exit 1' })
  impl.sessionsDeleteWorktree = () => []
  ;(options!.action as unknown as { onClick: () => void }).onClick()
  await flush()
  expect(calls.sessionsDeleteWorktree.at(-1)).toEqual([
    's1',
    { runArchive: false, approvedOnce: null }
  ])
  shown.mockRestore()
})

test('deleting a chat empties the pane that showed it', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  impl.sessionsDelete = async () => []
  await useApp.getState().deleteSession('s1', false)
  expect(calls.sessionsDelete).toEqual([['s1', false, { runArchive: false, approvedOnce: null }]])
  expect(focusedContent(useApp.getState())).toBeNull()
})

test("a browser tab belongs to the focused chat's worktree and goes with it", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  useApp.getState().openBrowser('https://a.com/')
  const page = () => allTabs(activeLayout(useApp.getState())).find((c) => c.kind === 'browser')
  expect(page()).toMatchObject({ target: { sessionId: 's1' } })
  // The right panel stays on the worktree while its page is in front.
  expect(panelTarget(useApp.getState())).toEqual({ sessionId: 's1' })
  // A link that wanted a new window opens beside its page, in the same worktree.
  const from = page()
  useApp.getState().openBrowser('https://b.com/', from?.kind === 'browser' ? from.id : '')
  expect(focusedContent(useApp.getState())).toMatchObject({
    url: 'https://b.com/',
    target: { sessionId: 's1' }
  })
  impl.sessionsDelete = async () => []
  await useApp.getState().deleteSession('s1', false)
  expect(page()).toMatchObject({ url: 'https://a.com/', target: { projectId: 'p1' } })
})

test("deleting a chat with its worktree closes that worktree's browser tabs", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  useApp.getState().openBrowser('https://a.com/')
  impl.sessionsDelete = async () => []
  await useApp.getState().deleteSession('s1', true)
  expect(allTabs(activeLayout(useApp.getState()))).toEqual([])
})

test('removing a project forgets it and its chats', async () => {
  await useApp.getState().load()
  await useApp.getState().removeProject('p1')
  const s = useApp.getState()
  expect(calls.projectsRemove).toEqual([['p1']])
  expect(s.projects.find((p) => p.id === 'p1')).toBeUndefined()
  expect(s.sessions.p1).toBeUndefined()
})

test('moving a project saves the new order and shows it at once', async () => {
  const other: Project = { id: 'p2', name: 'site', path: '/q', createdAt: 2 }
  impl.projectsList = () => [project, other]
  await useApp.getState().load()
  const done = useApp.getState().moveProject('p2', 0)
  expect(useApp.getState().projects.map((p) => p.id)).toEqual(['p2', 'p1'])
  await done
  expect(calls.projectsReorder).toEqual([[['p2', 'p1']]])
})

test('a failed project move puts the old order back and says so', async () => {
  const other: Project = { id: 'p2', name: 'site', path: '/q', createdAt: 2 }
  impl.projectsList = () => [project, other]
  impl.projectsReorder = () => Promise.reject({ code: 'storage.io', message: 'disk full' })
  await useApp.getState().load()
  await useApp.getState().moveProject('p2', 0)
  expect(useApp.getState().projects.map((p) => p.id)).toEqual(['p1', 'p2'])
  expect(errorToasts()).toHaveLength(1)
})

/** An agent to compare. */
const target = (accountId: string, model: string | null = null) => ({ accountId, model })

test('startCompare opens the new chats side by side and sends to all', async () => {
  const made = [session('c1'), session('c2', { accountId: 'a2' })]
  impl.sessionsCreate = () => made.shift()
  impl.accountsList = () => [account, { ...account, id: 'a2', client: 'codex' }]
  await useApp.getState().load()
  expect(
    await useApp
      .getState()
      .startCompare('p1', [target('a1'), target('a2', 'gpt-5.5')], 'Add rate limiting')
  ).toBe(true)
  const s = useApp.getState()
  expect(calls.sessionsCreate?.map((c) => (c[0] as { accountId: string }).accountId)).toEqual([
    'a1',
    'a2'
  ])
  expect(calls.sessionsCreate?.map((c) => c[0])).toMatchObject([
    { title: 'Add rate limiting', model: null },
    { title: 'Add rate limiting', model: 'gpt-5.5' }
  ])
  expect(groupsOf('p1')).toEqual([
    [{ kind: 'session', id: 'c1', view: 'chat' }],
    [{ kind: 'session', id: 'c2', view: 'chat' }]
  ])
  expect(s.compare).toEqual({ projectId: 'p1', ids: ['c1', 'c2'] })
  expect(calls.sessionsSend?.map((c) => c.slice(0, 2))).toEqual([
    ['c1', 'Add rate limiting'],
    ['c2', 'Add rate limiting']
  ])
})

test('more than three compared chats open as tabs, without the one that fails; keeping one archives the rest', async () => {
  const ids = ['c1', 'c2', 'c3', 'c4']
  const made = [...ids]
  let n = 0
  impl.sessionsCreate = () =>
    ++n === 2 ? Promise.reject({ code: 'x', message: 'no' }) : session(made.shift()!)
  impl.sessionsUpdate = (id) => session(id as string, { archivedAt: 1 })
  await useApp.getState().load()
  const targets = ['m1', 'm2', 'm3', 'm4', 'm5'].map((m) => target('a1', m))
  expect(await useApp.getState().startCompare('p1', targets, 'go')).toBe(true)
  expect(useApp.getState().compare?.ids).toEqual(ids)
  expect(groupsOf('p1')).toHaveLength(1)
  expect(compareOpen(useApp.getState())).toBe(true)
  await useApp.getState().keepCompared('c3')
  expect(calls.sessionsUpdate?.map((c) => c[0])).toEqual(['c1', 'c2', 'c4'])
  expect(groupsOf('p1')).toEqual([[{ kind: 'session', id: 'c3', view: 'chat' }]])
})

test('sendAll and stopAll reach both compared chats; closeCompare ends it', async () => {
  await useApp.getState().load()
  useApp.setState({ compare: { projectId: 'p1', ids: ['s1', 's2'] } })
  await useApp.getState().sendAll('again')
  expect(calls.sessionsSend?.map((c) => c.slice(0, 2))).toEqual([
    ['s1', 'again'],
    ['s2', 'again']
  ])
  await useApp.getState().stopAll()
  expect(calls.sessionsStop).toEqual([['s1'], ['s2']])
  useApp.getState().closeCompare()
  expect(useApp.getState().compare).toBeNull()
})

test('keeping one compared chat archives the other and leaves the kept one alone', async () => {
  await useApp.getState().load()
  const pane = (id: string) => ({ kind: 'session' as const, id, view: 'chat' as const })
  useApp.setState({
    compare: { projectId: 'p1', ids: ['s1', 's2'] },
    activeProject: 'p1',
    layouts: { p1: columns(pane('s1'), pane('s2')) }
  })
  await useApp.getState().keepCompared('s2')
  expect(calls.sessionsUpdate).toEqual([['s1', { archived: true }]])
  expect(groupsOf('p1')).toEqual([[pane('s2')]])
  expect(useApp.getState().compare).toBeNull()
})

test('the compare bar shows only while both compared chats are on screen', async () => {
  await useApp.getState().load()
  const pane = (id: string) => ({ kind: 'session' as const, id, view: 'chat' as const })
  useApp.setState({
    compare: { projectId: 'p1', ids: ['s1', 's2'] },
    activeProject: 'p1',
    layouts: { p1: columns(pane('s1'), pane('s2')) }
  })
  expect(compareOpen(useApp.getState())).toBe(true)
  useApp.setState({ layouts: { p1: layoutOf(pane('s1')) } })
  expect(compareOpen(useApp.getState())).toBe(false)
})

test("startCompare keeps the first chat in the list when the second can't be made", async () => {
  const made: (Session | Promise<never>)[] = [
    session('c1'),
    Promise.reject({ code: 'x', message: 'no' })
  ]
  impl.sessionsCreate = () => made.shift()
  impl.accountsList = () => [account, { ...account, id: 'a2' }]
  await useApp.getState().load()
  impl.sessionsList = () => [session('s1'), session('s2'), session('c1')]
  expect(await useApp.getState().startCompare('p1', [target('a1'), target('a2')], 'go')).toBe(false)
  expect(useApp.getState().sessions.p1.map((x) => x.id)).toContain('c1')
  expect(useApp.getState().compare).toBeNull()
})

test("the CLI's command list is kept per account from its start-up event", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  channels[0].onmessage({
    type: 'session_started',
    cli_session_id: 'c',
    model: null,
    commands: ['recap', 'sp:go'],
    skills: ['sp:go'],
    models: [],
    modes: []
  })
  const account = Object.values(useApp.getState().sessions)
    .flat()
    .find((x) => x.id === 's1')?.accountId
  expect(useApp.getState().cliCommands[account!]).toEqual({
    names: ['recap', 'sp:go'],
    skills: ['sp:go']
  })
})

test('the models and modes an OpenCode CLI offers are kept per account', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  channels[0].onmessage({
    type: 'session_started',
    cli_session_id: 'c',
    model: 'opencode/big-pickle',
    commands: [],
    skills: [],
    models: ['opencode/big-pickle', 'opencode/beam-free'],
    modes: ['build', 'plan']
  })
  const account = Object.values(useApp.getState().sessions)
    .flat()
    .find((x) => x.id === 's1')?.accountId
  expect(useApp.getState().cliOptions[account!]).toEqual({
    models: ['opencode/big-pickle', 'opencode/beam-free'],
    modes: ['build', 'plan']
  })
})

test("the command list also comes from a session's stored history", async () => {
  impl.sessionsMessages = () => [
    {
      seq: 1,
      role: 'system',
      event: {
        type: 'session_started',
        cli_session_id: 'c',
        model: null,
        commands: ['recap'],
        skills: [],
        models: [],
        modes: []
      },
      createdAt: 1
    }
  ]
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  const account = Object.values(useApp.getState().sessions)
    .flat()
    .find((x) => x.id === 's1')?.accountId
  expect(useApp.getState().cliCommands[account!]).toEqual({ names: ['recap'], skills: [] })
})

/** Opens s1 and sends, so channel 0 carries s1's live events. */
async function liveS1() {
  localStorage.clear()
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  delete calls.notify
}

test('a permission request notifies after a moment, unless it was answered automatically', async () => {
  await liveS1()
  vi.useFakeTimers()
  try {
    channels[0].onmessage({ type: 'permission_request', id: 'r1', tool: 'Bash', input: {} })
    channels[0].onmessage({ type: 'permission_request', id: 'r2', tool: 'Edit', input: {} })
    channels[0].onmessage({
      type: 'permission_answered',
      id: 'r2',
      decision: 'allow',
      automatic: true,
      answers: []
    })
    await vi.advanceTimersByTimeAsync(2000)
  } finally {
    vi.useRealTimers()
  }
  expect(calls.notify).toHaveLength(1)
  expect(calls.notify[0][0]).toContain('Work')
  expect(calls.notify[0][1]).toContain('Bash')
})

test('a failed turn notifies as a failure, not as a reply', async () => {
  await liveS1()
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: null,
    is_error: true,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  await flush()
  expect(calls.notify).toHaveLength(1)
  expect(calls.notify[0][0]).toBe(i18n.t('notify.failedTitle', { account: 'Work' }))
})

test('a snoozed chat comes back unread when its time passes, told once', async () => {
  await liveS1()
  useApp.setState({ sessions: { p1: [session('s1'), session('s2', { snoozedUntil: 100 })] } })
  await useApp.getState().wakeDue(99)
  expect(calls.notify).toBeUndefined()
  impl.sessionsList = () => [session('s1'), session('s2', { unread: true })]
  await useApp.getState().wakeDue(100)
  await useApp.getState().wakeDue(101)
  expect(calls.sessionsUpdate.at(-1)).toEqual(['s2', { snoozedUntil: null, unread: true }])
  await flush()
  expect(calls.notify).toHaveLength(1)
  expect(calls.notify[0][0]).toBe(i18n.t('notify.snoozeOver'))
})

test('an error wakes a snoozed chat, a finished reply does not', async () => {
  await liveS1()
  delete calls.sessionsUpdate
  impl.sessionsList = () => [session('s1', { snoozedUntil: 8.64e15 })]
  useApp.setState({ sessions: { p1: [session('s1', { snoozedUntil: 8.64e15 })] } })
  const end = { type: 'turn_end', cost_usd: null, duration_ms: null, context_tokens: null } as const
  channels[0].onmessage({ ...end, is_error: false, context_window: null })
  await flush()
  expect(JSON.stringify(calls.sessionsUpdate ?? [])).not.toContain('snoozedUntil')
  channels[0].onmessage({ ...end, is_error: true, context_window: null })
  await flush()
  expect(calls.sessionsUpdate).toContainEqual(['s1', { snoozedUntil: null }])
})

test('a failed turn out of sight adds no unread mark', async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().send({ sessionId: 's1' }, 'hi')
  await useApp.getState().open({ kind: 'session', id: 's2', view: 'chat' })
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: null,
    is_error: true,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  await flush()
  expect(calls.sessionsUpdate).toBeUndefined()
})

test('a limit at 100% notifies once per window', async () => {
  await liveS1()
  const usage: AgentEvent = {
    type: 'usage',
    five_hour_pct: 100,
    five_hour_resets_at: null,
    seven_day_pct: 10,
    seven_day_resets_at: null
  }
  channels[0].onmessage(usage)
  channels[0].onmessage(usage)
  expect(calls.notify).toHaveLength(1)
  expect(calls.notify[0][0]).toBe(i18n.t('notify.limitTitle', { account: 'Work' }))
})

test('a limit at 80% warns once if that is on, and not again at 100%', async () => {
  await liveS1()
  localStorage.setItem('nexum.notifications', JSON.stringify({ near: true }))
  const at = (five_hour_pct: number): AgentEvent => ({
    type: 'usage',
    five_hour_pct,
    five_hour_resets_at: 'near-1',
    seven_day_pct: 10,
    seven_day_resets_at: null
  })
  for (const pct of [79, 81, 90, 100]) {
    channels[0].onmessage(at(pct))
  }
  localStorage.removeItem('nexum.notifications')
  expect(calls.notify.map((c) => c[0])).toEqual([
    i18n.t('notify.nearTitle', { account: 'Work' }),
    i18n.t('notify.limitTitle', { account: 'Work' })
  ])
})

test("a saved command that exits notifies with its exit code; a closed shell doesn't", async () => {
  impl.commandsList = () => [
    {
      id: 'c1',
      projectId: 'p1',
      label: '',
      agent: null,
      appendEnter: true,
      command: 'bun run test',
      createdAt: 1
    }
  ]
  await liveS1()
  term.listener('command:c1', false, 1)
  term.listener('terminal:t9', false, undefined)
  expect(calls.notify).toHaveLength(1)
  expect(calls.notify[0][1]).toContain('bun run test')
  expect(calls.notify[0][1]).toContain('1')
})

test('a turn that fails right after a limit is reached sends one notification, not two', async () => {
  await liveS1()
  channels[0].onmessage({
    type: 'usage',
    five_hour_pct: 100,
    five_hour_resets_at: '1900000000',
    seven_day_pct: 10,
    seven_day_resets_at: null
  })
  channels[0].onmessage({
    type: 'turn_end',
    cost_usd: null,
    is_error: true,
    duration_ms: null,
    context_tokens: null,
    context_window: null
  })
  expect(calls.notify).toHaveLength(1)
})

test('a chat working towards a goal tells of its reply only when it is reached', async () => {
  await liveS1()
  localStorage.setItem('nexum.notifications', JSON.stringify({ reply: true }))
  const goal = (status: 'active' | 'complete') =>
    channels[0].onmessage({
      type: 'goal',
      goal: { objective: 'all green', status, tokensUsed: 1, timeUsedSeconds: 1 }
    })
  const end = () =>
    channels[0].onmessage({
      type: 'turn_end',
      cost_usd: null,
      is_error: false,
      duration_ms: null,
      context_tokens: null,
      context_window: null
    })
  goal('active')
  end()
  expect(calls.notify).toBeUndefined()
  goal('complete')
  end()
  expect(calls.notify).toHaveLength(1)
})

test("a permission request whose turn ended before the delay doesn't notify", async () => {
  await liveS1()
  vi.useFakeTimers()
  try {
    channels[0].onmessage({ type: 'permission_request', id: 'r1', tool: 'Bash', input: {} })
    channels[0].onmessage({
      type: 'turn_end',
      cost_usd: null,
      is_error: false,
      duration_ms: null,
      context_tokens: null,
      context_window: null
    })
    delete calls.notify // the "Reply ready" one
    await vi.advanceTimersByTimeAsync(2000)
  } finally {
    vi.useRealTimers()
  }
  expect(calls.notify).toBeUndefined()
})

test('opening a session from the sidebar leaves the Review screen', async () => {
  await useApp.getState().load()
  useApp.getState().setScreen('review')
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  expect(useApp.getState().screen).toBe('work')
})

test('send passes attachments to the backend', async () => {
  await useApp.getState().load()
  await useApp.getState().send({ sessionId: 's1' }, 'look', [{ path: '/x/a.png' }])
  expect(calls.sessionsSend[0].slice(0, 3)).toEqual(['s1', 'look', [{ path: '/x/a.png' }]])
})

test('opening a search hit opens the chat and asks it to jump to that message', async () => {
  await useApp.getState().load()
  await useApp.getState().openAt('s1', 4)
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 's1', view: 'chat' })
  // Message 4 is the fourth stored event: index 3.
  expect(useApp.getState().jump).toEqual({ sessionId: 's1', index: 3 })
  useApp.getState().clearJump()
  expect(useApp.getState().jump).toBeNull()
})

test('a turn from the phone in a chat not opened yet reads its history first', async () => {
  const said = { type: 'user_message', text: 'from the phone', attachments: [] }
  impl.sessionsMessages = () => [
    { seq: 1, event: { type: 'text_delta', text: 'earlier' }, createdAt: 1 },
    { seq: 2, event: said, createdAt: 2 }
  ]
  await useApp.getState().load()
  listeners.get('session://event')?.({ payload: { sessionId: 's1', event: said } })
  await vi.waitFor(() =>
    expect(useApp.getState().events['s1']?.map((e) => e.event)).toEqual([
      { type: 'text_delta', text: 'earlier' },
      said
    ])
  )
})

test("session events from the phone land in that session's chat", async () => {
  await useApp.getState().load()
  useApp.setState({ events: { s1: [] } })
  listeners.get('session://event')?.({
    payload: {
      sessionId: 's1',
      event: { type: 'user_message', text: 'from the phone', attachments: [] }
    }
  })
  const events = useApp.getState().events['s1'] ?? []
  expect(events.map((e) => e.event)).toContainEqual({
    type: 'user_message',
    text: 'from the phone',
    attachments: []
  })
})

/** A team of sessions t1–t3 in project p1. */
const team = {
  id: 'team1',
  projectId: 'p1',
  name: 'Voice input',
  auto: false,
  maxRounds: 3,
  reviews: 0,
  createdAt: 1,
  agents: [
    { role: 'planner' as const, sessionId: 't1' },
    { role: 'builder' as const, sessionId: 't2' },
    { role: 'reviewer' as const, sessionId: 't3' }
  ],
  handovers: []
}

test('a new team opens its three agents side by side, the Planner focused', async () => {
  await useApp.getState().load()
  impl.teamCreate = () => team
  impl.teamsList = () => [team]
  const made = await useApp.getState().createTeam({
    projectId: 'p1',
    name: 'Voice input',
    agents: [],
    auto: false,
    maxRounds: 3
  })
  expect(made).toBe(true)
  expect(groupsOf('p1')).toEqual(
    ['t1', 't2', 't3'].map((id) => [{ kind: 'session', id, view: 'chat' }])
  )
  expect(focusedContent(useApp.getState())).toEqual({ kind: 'session', id: 't1', view: 'chat' })
  expect(useApp.getState().teams['p1']).toEqual([team])
})

test('a team change from the backend reloads the teams', async () => {
  await useApp.getState().load()
  impl.teamsList = () => [{ ...team, reviews: 1 }]
  listeners.get('team://changed')?.({ payload: null })
  await vi.waitFor(() => expect(useApp.getState().teams['p1']?.[0]?.reviews).toBe(1))
})

test("a background limits reading reloads that account's usage", async () => {
  await useApp.getState().load()
  impl.usageLatest = () => ({ ts: 2, status: 'probe', usage: { fiveHourPct: 55 }, costUsd: null })
  listeners.get('usage://updated')?.({ payload: 'a1' })
  await vi.waitFor(() => expect(useApp.getState().usage.a1?.status).toBe('probe'))
})

/** The active project's tabs as kinds, and the active tab's kind. */
const tabKinds = () => (useApp.getState().panelTabs.p1?.tabs ?? []).map((t) => t.kind)
const activeTab = () => {
  const p = useApp.getState().panelTabs.p1
  return p?.tabs.find((t) => t.id === p.active)
}

/** The active project's main-area tabs. */
const mainTabs = () => allTabs(activeLayout(useApp.getState()))
/** The active project's focused tab. */
const shownTab = () => focusedContent(useApp.getState()) as { id: string } | null

test('a file click opens a preview tab in the main area, and reuses it when that file is open', () => {
  useApp.setState({ activeProject: 'p1', rightPanel: false, screen: 'work' })
  useApp.getState().openPreview({ sessionId: 's1' }, 'src/a.rs')
  const s = useApp.getState()
  expect(s.screen).toBe('work')
  expect(s.rightPanel).toBe(false)
  expect(shownTab()).toMatchObject({
    kind: 'preview',
    target: { sessionId: 's1' },
    path: 'src/a.rs'
  })
  const first = shownTab()!.id
  useApp.getState().openPreview({ sessionId: 's1' }, 'src/b.rs')
  expect(mainTabs().map((t) => t.kind)).toEqual(['preview', 'preview'])
  useApp.getState().openPreview({ sessionId: 's1' }, 'src/a.rs')
  expect(shownTab()!.id).toBe(first)
  expect(mainTabs()).toHaveLength(2)
})

test('a Markdown preview gets its own tab beside the file tab, and is reused', () => {
  useApp.setState({ activeProject: 'p1' })
  useApp.getState().openPreview({ sessionId: 's1' }, 'README.md')
  useApp.getState().openPreview({ sessionId: 's1' }, 'README.md', { markdown: true })
  expect(shownTab()).toMatchObject({ kind: 'preview', path: 'README.md', markdown: true })
  const md = shownTab()!.id
  useApp.getState().openPreview({ sessionId: 's1' }, 'README.md')
  expect(shownTab()!.id).not.toBe(md)
  useApp.getState().openPreview({ sessionId: 's1' }, 'README.md', { markdown: true })
  expect(shownTab()!.id).toBe(md)
  expect(mainTabs()).toHaveLength(2)
})

test('a shortcut switches to an open tab of its kind, else opens one; a repeat closes the panel', () => {
  useApp.setState({ activeProject: 'p1', rightPanel: false })
  useApp.getState().panelShortcut('changes')
  // The project's first tab is Changes already.
  expect(useApp.getState().rightPanel).toBe(true)
  expect(tabKinds()).toEqual(['changes'])
  useApp.getState().panelShortcut('files')
  expect(tabKinds()).toEqual(['changes', 'files'])
  expect(activeTab()!.kind).toBe('files')
  useApp.getState().panelShortcut('changes')
  expect(activeTab()!.kind).toBe('changes')
  expect(tabKinds()).toEqual(['changes', 'files'])
  useApp.getState().panelShortcut('changes')
  expect(useApp.getState().rightPanel).toBe(false)
  // From a menu tab (all closed but one menu), the shortcut fills it.
  const p1 = useApp.getState().panelTabs.p1
  useApp.setState({
    panelTabs: { p1: { tabs: [...p1.tabs, { id: 'm', kind: 'menu' }], active: 'm' } }
  })
  useApp.getState().panelShortcut('agent')
  expect(tabKinds()).toEqual(['changes', 'files', 'agent'])
  expect(useApp.getState().rightPanel).toBe(true)
})

test('the panel opens by itself when the shown chat gets a changed file, unless the user closed it', async () => {
  localStorage.clear()
  const files = (...paths: string[]) =>
    paths.map((path) => ({ path, code: 'M', work: 'M' })) as ReturnType<typeof status>['files']
  const refresh = async (...paths: string[]) => {
    impl.gitStatus = () => ({ ...status(), files: files(...paths) })
    await useApp.getState().refreshGit({ sessionId: 's1' })
  }
  impl.sessionsList = () => [session('s1')]
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  useApp.setState({ rightPanel: false, git: {} })
  // What was changed before is no news.
  await refresh('a.ts')
  expect(useApp.getState().rightPanel).toBe(false)
  await refresh('a.ts', 'b.ts')
  expect(useApp.getState().rightPanel).toBe(true)
  expect(activeTab()!.kind).toBe('changes')
  useApp.getState().toggleRightPanel()
  await refresh('a.ts', 'b.ts', 'c.ts')
  expect(useApp.getState().rightPanel).toBe(false)
})

test('a new chat starts with the panel closed, and the choice of the others is kept', async () => {
  localStorage.clear()
  await useApp.getState().load()
  useApp.setState({ rightPanel: false })
  useApp.getState().toggleRightPanel()
  await useApp.getState().open({ kind: 'draft', projectId: 'p1' })
  expect(useApp.getState().rightPanel).toBe(false)
  expect(localStorage.getItem('nexum.rightPanel')).toBe('true')
})

test('showChanges switches to the Changes tab, opening one if it was closed', () => {
  useApp.setState({ activeProject: 'p1', rightPanel: false })
  useApp.getState().panelShortcut('files')
  useApp.getState().showChanges()
  expect(activeTab()!.kind).toBe('changes')
  useApp.getState().closePanelTab(activeTab()!.id)
  useApp.getState().showChanges()
  expect(tabKinds()).toEqual(['files', 'changes'])
  expect(useApp.getState().rightPanel).toBe(true)
})

test('tabs are kept per project, and come back after a reload without missing projects', async () => {
  localStorage.clear()
  await useApp.getState().load()
  useApp.setState({ activeProject: 'p1' })
  useApp.getState().openPanelItem('agent')
  useApp.setState({ activeProject: 'p2' })
  useApp.getState().openPanelItem('files')
  expect(tabKinds()).toEqual(['changes', 'agent'])
  expect(useApp.getState().panelTabs.p2.tabs.map((t) => t.kind)).toEqual(['changes', 'files'])
  const saved = useApp.getState().panelTabs.p1
  // A restart: the store starts over and loads; p2 no longer exists.
  useApp.setState({ ...initialState, panelTabs: {} })
  await useApp.getState().load()
  expect(useApp.getState().panelTabs).toEqual({ p1: saved })
})

test("the Terminal tool opens a shell tab in the focused chat's folder", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  const panel = useApp.getState().panelTabs
  useApp.getState().openPanelItem('terminal')
  await flush()
  const shown = focusedContent(useApp.getState())
  expect(shown?.kind).toBe('terminal')
  expect(term.started).toEqual([`terminal:${(shown as { id: string }).id}`])
  expect(calls.ptyOpenShell?.[0]?.[0]).toEqual({ sessionId: 's1' })
  // With its own history, the setting's default.
  expect(calls.ptyOpenShell?.[0]?.[4]).toBe(true)
  expect(useApp.getState().panelTabs).toBe(panel)
})

/** The side chat the Side chat tab shows now, by id (null: a blank one). */
const shownSide = () => {
  const st = useApp.getState()
  return shownSideChat(st, sideKey(st)!)?.id ?? null
}
/** A session pane. */
const chatPane = (id: string) => ({ kind: 'session' as const, id, view: 'chat' as const })

test('a first side message makes a Plan-mode session linked to the focused chat, on the picked account', async () => {
  impl.accountsList = () => [account, { ...account, id: 'a2', name: 'Home' }]
  await useApp.getState().load()
  await useApp.getState().open(chatPane('s1'))
  expect(shownSide()).toBeNull()
  impl.sessionsCreate = () => session('side', { parentSessionId: 's1', accountId: 'a2' })
  const ok = await useApp
    .getState()
    .sendSide('s1', { accountId: 'a2', model: null, effort: null, permissionMode: 'plan' }, 'Why?')
  expect(ok).toBe(true)
  expect(calls.sessionsCreate[0][0]).toMatchObject({
    projectId: 'p1',
    accountId: 'a2',
    permissionMode: 'plan',
    parentSessionId: 's1',
    useWorktree: false
  })
  expect(calls.sessionsSend[0].slice(0, 2)).toEqual(['side', 'Why?'])
  expect(shownSide()).toBe('side')
  // The main chat's pane still shows the main chat.
  expect(focusedContent(useApp.getState())).toEqual(chatPane('s1'))
})

test('the side chat follows the focused chat; New side chat starts a blank one', async () => {
  impl.sessionsList = () => [
    session('s1'),
    session('s2'),
    session('old', { parentSessionId: 's1' }),
    session('x1', { parentSessionId: 's1' }),
    session('x2', { parentSessionId: 's2' })
  ]
  await useApp.getState().load()
  useApp.setState({
    activeProject: 'p1',
    layouts: { p1: columns(chatPane('s1'), chatPane('s2')) }
  })
  // The newest side chat of the focused chat.
  expect(shownSide()).toBe('x1')
  useApp.getState().focusGroup(groupOrder(useApp.getState().layouts.p1.root)[1])
  expect(shownSide()).toBe('x2')
  useApp.getState().newSideChat('s2')
  expect(shownSide()).toBeNull()
  useApp.getState().focusGroup(groupOrder(useApp.getState().layouts.p1.root)[0])
  expect(shownSide()).toBe('x1')
  // A draft pane has the project as its key.
  useApp.setState({
    layouts: { p1: layoutOf({ kind: 'draft', projectId: 'p1' }) }
  })
  expect(sideKey(useApp.getState())).toBe('p:p1')
})

test("opening a side chat (from search) shows it in its main chat's panel", async () => {
  impl.sessionsList = () => [session('s1'), session('s2'), session('x1', { parentSessionId: 's1' })]
  await useApp.getState().load()
  useApp.setState({ rightPanel: false })
  await useApp.getState().openAt('x1', 3)
  const st = useApp.getState()
  expect(focusedContent(st)).toEqual(chatPane('s1'))
  expect(st.rightPanel).toBe(true)
  expect(activeTab()!.kind).toBe('sidechat')
  expect(shownSide()).toBe('x1')
})

test('Open as chat clears the link and puts the side chat in a free pane', async () => {
  impl.sessionsList = () => [session('s1'), session('s2'), session('x1', { parentSessionId: 's1' })]
  await useApp.getState().load()
  useApp.setState({
    activeProject: 'p1',
    layouts: { p1: layoutOf(chatPane('s1')) }
  })
  impl.sessionsList = () => [session('s1'), session('s2'), session('x1')]
  await useApp.getState().openAsChat('x1')
  expect(calls.sessionsOpenAsChat[0]).toEqual(['x1'])
  expect(groupsOf('p1')).toEqual([[chatPane('s1')], [chatPane('x1')]])
  useApp.getState().focusGroup(groupOrder(useApp.getState().layouts.p1.root)[0])
  expect(shownSide()).toBeNull()
})

test('Open as chat with no free pane adds a pane, keeping the main chat on screen', async () => {
  impl.sessionsList = () => [session('s1'), session('x1', { parentSessionId: 's1' })]
  await useApp.getState().load()
  useApp.setState({
    activeProject: 'p1',
    layouts: { p1: layoutOf(chatPane('s1')) }
  })
  impl.sessionsList = () => [session('s1'), session('x1')]
  await useApp.getState().openAsChat('x1')
  expect(groupsOf('p1')).toEqual([[chatPane('s1')], [chatPane('x1')]])
})

test('Ask about this chat returns the summary and sends nothing', async () => {
  await useApp.getState().load()
  impl.sessionsSideContext = () => 'Context from the main chat:\n\nIt fixes the rail.'
  const text = await useApp.getState().sideContext('s1', 'a1')
  expect(text).toBe('Context from the main chat:\n\nIt fixes the rail.')
  expect(calls.sessionsSideContext[0]).toEqual(['s1', 'a1'])
  expect(calls.sessionsSend).toBeUndefined()
})

test('the Side chat shortcut opens or switches to its tab, and never closes the panel', () => {
  useApp.setState({ activeProject: 'p1', rightPanel: false })
  useApp.getState().panelShortcut('sidechat')
  expect(useApp.getState().rightPanel).toBe(true)
  expect(activeTab()!.kind).toBe('sidechat')
  useApp.getState().panelShortcut('sidechat')
  expect(useApp.getState().rightPanel).toBe(true)
  expect(tabKinds()).toEqual(['changes', 'sidechat'])
})

test('useAppQuiet skips redraws for text streaming in sessions it does not watch', () => {
  const text = (t: string) => [{ event: delta(t), at: 1 }]
  useApp.setState({ events: { s1: text('a'), s2: text('b') } })
  let renders = 0
  renderHook(() => {
    renders++
    return useAppQuiet(['s1'])
  })
  const start = renders
  // Another session's reply grows: no redraw.
  act(() => useApp.setState((s) => ({ events: { ...s.events, s2: text('bc') } })))
  expect(renders).toBe(start)
  // The watched session's reply grows, a new event arrives elsewhere, or other state changes: redraw.
  act(() => useApp.setState((s) => ({ events: { ...s.events, s1: text('ab') } })))
  expect(renders).toBe(start + 1)
  act(() =>
    useApp.setState((s) => ({
      events: { ...s.events, s2: [...s.events.s2, { event: delta('x'), at: 2 }] }
    }))
  )
  expect(renders).toBe(start + 2)
  act(() => useApp.setState({ continuing: 's2' }))
  expect(renders).toBe(start + 3)
})

test('a panel tab moves to a new place and the order is kept', () => {
  useApp.setState({ activeProject: 'p1', rightPanel: false })
  useApp.getState().panelShortcut('files')
  useApp.getState().panelShortcut('agent')
  expect(tabKinds()).toEqual(['changes', 'files', 'agent'])
  const agent = activeTab()!.id
  useApp.getState().movePanelTab(agent, 1)
  expect(tabKinds()).toEqual(['changes', 'agent', 'files'])
  // The moved tab stays the active one, and the order is saved for the next launch.
  expect(activeTab()!.id).toBe(agent)
  expect(
    JSON.parse(localStorage.getItem('nexum.panelTabs')!).p1.tabs.map(
      (t: { kind: string }) => t.kind
    )
  ).toEqual(['changes', 'agent', 'files'])
})

test('a browser tab opens in the profile new tabs use, or the one of the page that opened it', async () => {
  const { setBrowserPrefs } = await import('../lib/browserPrefs')
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    layouts: { p1: layoutOf({ kind: 'browser', id: 'b0', url: 'https://a.com/' }) }
  })
  const opened = (url: string) =>
    allTabs(activeLayout(useApp.getState())).find((c) => c.kind === 'browser' && c.url === url)
  setBrowserPrefs({ profile: 'w1' })
  useApp.getState().openBrowser('https://b.com/')
  const made = opened('https://b.com/')
  expect(made).toMatchObject({ profile: 'w1' })
  setBrowserPrefs({ profile: 'default' })
  useApp.getState().openBrowser('https://c.com/', made?.kind === 'browser' ? made.id : '')
  expect(opened('https://c.com/')).toMatchObject({ profile: 'w1' })
  setBrowserPrefs({ profile: 'w1' })
  useApp.getState().openBrowser('https://d.com/', 'b0')
  expect(opened('https://d.com/')).not.toHaveProperty('profile')
  setBrowserPrefs({ profile: 'default' })
})

test('loading again keeps where the user is: project, statuses, live and unfinished tabs', async () => {
  const other: Project = { id: 'p2', name: 'site', path: '/q', createdAt: 2 }
  const lists: Record<string, Session[]> = {
    p1: [session('s1'), session('s2')],
    p2: [session('s9', { projectId: 'p2' }), session('s8', { projectId: 'p2' })]
  }
  impl.projectsList = () => [project, other]
  impl.sessionsList = (id) => lists[id as string]
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's8', view: 'chat' })
  await useApp.getState().open({ kind: 'session', id: 's9', view: 'chat' })
  await useApp.getState().openCli('s9')
  useCreating.setState({ list: { c1: { request: { projectId: 'p2' } } as never } })
  await useApp.getState().open({ kind: 'creating', id: 'c1' })
  await useApp.getState().open({ kind: 'setup', id: 's9' })
  const panelTabs = { p2: { tabs: [{ id: 't', kind: 'changes' as const }], active: 't' } }
  useApp.setState({ panelTabs })
  impl.accountsStatus = () => new Promise(() => {})
  lists.p2 = [session('s9', { projectId: 'p2', title: 'renamed' })]
  let shown = 0
  const stop = useApp.subscribe((s) => (shown += s.activeProject === 'p2' ? 0 : 1))

  void useApp.getState().load()
  await flush()
  stop()
  const s = useApp.getState()
  expect(shown).toBe(0)
  expect(s.sessions.p2.map((x) => x.title)).toEqual(['renamed'])
  // Only the tab of the chat that is gone went.
  expect(allTabs(s.layouts.p2)).toEqual([
    { kind: 'session', id: 's9', view: 'cli' },
    { kind: 'creating', id: 'c1' },
    { kind: 'setup', id: 's9' }
  ])
  expect(s.panelTabs).toEqual(panelTabs)
  expect(s.status.a1).toEqual({ signedIn: true, method: 'claude.ai' })

  // The project shown is gone: the first one takes its place.
  impl.projectsList = () => [project]
  void useApp.getState().load()
  await flush()
  expect(useApp.getState().activeProject).toBe('p1')
  expect(useApp.getState().layouts.p2).toBeUndefined()
  useCreating.setState({ list: {} })
})

test('what is made or opened while the lists are read stays', async () => {
  await useApp.getState().load()
  let answer: (list: unknown) => void = () => {}
  impl.sectionsList = () => new Promise((r) => (answer = r))
  const again = useApp.getState().load()
  await flush()
  useApp.getState().addSession(session('s3'))
  await useApp.getState().open({ kind: 'session', id: 's3', view: 'chat' })
  answer([])
  await again
  const s = useApp.getState()
  expect(s.sessions.p1.map((x) => x.id)).toEqual(['s1', 's2', 's3'])
  expect(allTabs(s.layouts.p1)).toEqual([{ kind: 'session', id: 's3', view: 'chat' }])
})

test("a list that can't be read again leaves the chats and their tabs", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  impl.sessionsList = () => Promise.reject({ code: 'storage.failed', message: '' })
  await useApp.getState().load()
  const s = useApp.getState()
  expect(s.sessions.p1.map((x) => x.id)).toEqual(['s1', 's2'])
  expect(allTabs(s.layouts.p1)).toHaveLength(1)
})

test("a sync brings an open chat of another computer its new messages, and leaves this one's", async () => {
  const said = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      sessionId: 's1',
      seq: i,
      role: 'user',
      event: { type: 'user_message', text: `m${i}`, attachments: [] },
      createdAt: i
    }))
  impl.sessionsList = () => [session('s1', { originDevice: 'laptop' }), session('s2')]
  impl.sessionsMessages = () => said(1)
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().open({ kind: 'session', id: 's2', view: 'chat' })
  const before = useApp.getState().events
  await useApp.getState().load()
  await flush()
  // Nothing new: the transcript is not drawn again.
  expect(useApp.getState().events.s1).toBe(before.s1)
  impl.sessionsMessages = () => said(3)
  await useApp.getState().load()
  await flush()
  const { events } = useApp.getState()
  expect(events.s1).toHaveLength(3)
  expect(events.s2).toBe(before.s2)
})

test("a new chat whose first message can't be sent gives it back in that chat", async () => {
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'draft', projectId: 'p1' })
  impl.sessionsCreate = () => session('s3')
  impl.sessionsSend = () => Promise.reject({ code: 'attachment.too_big', message: '' })
  await useApp.getState().send({ draftProjectId: 'p1' }, 'a long prompt', [{ path: '/big.png' }])
  const s = useApp.getState()
  expect(s.prefill).toEqual({ s3: 'a long prompt' })
  expect(s.prefillFiles).toEqual({ s3: ['/big.png'] })
})

test('text that was not sent is back in its box after a restart', async () => {
  useApp.setState(initialState)
  impl.draftsList = () => [{ id: 's1', text: 'half a', files: ['/a.png'] }]
  await useApp.getState().load()
  expect(useApp.getState().prefill.s1).toBe('half a')
  expect(useApp.getState().prefillFiles.s1).toEqual(['/a.png'])
  // Later loads (after a sync) leave what is typed by then alone.
  useApp.getState().clearPrefill('s1')
  await useApp.getState().load()
  expect(useApp.getState().prefill.s1).toBeUndefined()
  delete impl.draftsList
})

test('a moved chat leaves its project and stays on screen in the other', async () => {
  const other = { ...project, id: 'p2', name: 'api' }
  impl.projectsList = () => [project, other]
  let at = 'p1'
  impl.sessionsList = (id) => (id === at ? [session('s1', { projectId: at })] : [])
  impl.sessionsMove = () => void (at = 'p2')
  await useApp.getState().load()
  await useApp.getState().open({ kind: 'session', id: 's1', view: 'chat' })
  await useApp.getState().moveChat('s1', 'p2')
  const s = useApp.getState()
  expect([s.sessions.p1, s.sessions.p2.map((x) => x.id)]).toEqual([[], ['s1']])
  expect(s.activeProject).toBe('p2')
  expect(allTabs(s.layouts.p1)).toEqual([])
  expect(allTabs(s.layouts.p2)).toMatchObject([{ kind: 'session', id: 's1' }])
})

test('a chat without a project gets its own group once, and its own folder', async () => {
  const none = { ...project, id: 'p0', name: 'No project', path: '/data/scratch', scratch: true }
  impl.projectsScratch = () => none
  impl.sessionsList = (id) => (id === 'p0' ? [session('s1', { projectId: 'p0' })] : [])
  await useApp.getState().load()
  await useApp.getState().newLooseChat()
  await useApp.getState().newLooseChat()
  const s = useApp.getState()
  expect(s.projects.map((p) => p.id)).toEqual(['p1', 'p0'])
  expect(focusedContent(s)).toEqual({ kind: 'draft', projectId: 'p0' })
  const chats = { ...s, sessions: { p0: [session('s1', { projectId: 'p0', worktreePath: null })] } }
  expect(folderOf(chats, { sessionId: 's1' })).toBe('/data/scratch/s1')
})
