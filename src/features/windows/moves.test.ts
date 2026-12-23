/** Tests for moving tabs between windows: what goes along, and what must never be lost. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { Session } from '../../lib/api'

/** What was sent to other windows, in order: [to, name, payload]. */
const sent: [string, string, unknown][] = []
const listeners = new Map<string, (e: { payload: unknown }) => void>()
vi.mock('@tauri-apps/api/event', () => ({
  emit: async (name: string, payload: unknown) => void sent.push(['*', name, payload]),
  emitTo: async (to: string, name: string, payload: unknown) => void sent.push([to, name, payload]),
  listen: async (name: string, fn: (e: { payload: unknown }) => void) => {
    listeners.set(name, fn)
    return () => {}
  }
}))
const calls: Record<string, unknown[][]> = {}
let openFails = false
vi.mock('../../lib/api', async (actual) => {
  const real = await actual<object>()
  /** A wrapper that records its call and answers `value`. */
  const fake =
    (name: string, value: unknown = null) =>
    async (...args: unknown[]) => {
      ;(calls[name] ??= []).push(args)
      if (name === 'windowOpen' && openFails) {
        throw { code: 'window.open', message: 'no' }
      }
      return value
    }
  return {
    ...real,
    windowOpen: fake('windowOpen', 'w-1'),
    windowShow: fake('windowShow'),
    layoutsSave: fake('layoutsSave'),
    sessionsMessages: fake('sessionsMessages', []),
    sessionsList: fake('sessionsList', []),
    sessionsUpdate: fake('sessionsUpdate')
  }
})
/** The fake terminals: which run, which were taken over. */
const term = { live: new Set<string>(), adopted: [] as string[] }
vi.mock('../terminals/registry', () => ({
  terminals: {
    subscribe: () => () => {},
    isRunning: (key: string) => term.live.has(key),
    release: async (key: string) =>
      term.live.delete(key)
        ? { id: `pty-${key}`, running: true, text: 'said', cols: 80, rows: 24 }
        : null,
    adopt: async (key: string) => {
      term.live.add(key)
      term.adopted.push(key)
    }
  }
}))

const { initialState, useApp } = await import('../../stores/app')
const { allTabs, layoutOf, tabKey } = await import('../../stores/layout')
const { useWindows } = await import('../../stores/windows')
const { canMove, moveTabs, moveWorktree, take } = await import('./moves')
const { startWindows } = await import('./peers')

const chat = { kind: 'session', id: 's1', view: 'chat' } as const
const shell = { kind: 'terminal', id: 't1' } as const
const page = { kind: 'browser', id: 'b1', url: null } as const
/** The keys of project p1's tabs here. */
const here = () => allTabs(useApp.getState().layouts.p1).map(tabKey)
/** The other window, showing `tabs`. */
const other = (...tabs: Parameters<typeof tabKey>[0][]) =>
  useWindows.setState({
    others: {
      'w-1': {
        title: 'Shop',
        focused: false,
        running: [],
        shown: tabs.map(tabKey),
        tabs: tabs.map((tab) => ({ projectId: 'p1', tab }))
      }
    }
  })

beforeEach(() => {
  sent.length = 0
  openFails = false
  for (const k of Object.keys(calls)) {
    delete calls[k]
  }
  term.live = new Set()
  term.adopted = []
  useWindows.setState({ others: {} })
  useApp.setState({
    ...initialState,
    ready: 'ok',
    activeProject: 'p1',
    projects: [{ id: 'p1', name: 'shop' }] as never,
    sessions: {
      p1: [{ id: 's1', projectId: 'p1', title: 'Fix', status: 'idle' } as unknown as Session]
    },
    events: { s1: [] },
    layouts: { p1: layoutOf(chat, shell, page) },
    terminalsByProject: { p1: [{ id: 't1', name: 'dev', session: 's1' }] }
  })
})

test('a chat and its terminal open in a new window with what was typed', async () => {
  term.live.add('terminal:t1')
  useApp.setState({ prefill: { s1: 'half a thought' } })
  await moveTabs('p1', [chat, shell], null)
  expect(here()).toEqual(['browser:b1'])
  const start = JSON.parse(calls.windowOpen[0][1] as string)
  expect(start).toMatchObject([
    { projectId: 'p1', tab: chat, typed: 'half a thought' },
    { tab: shell, terminal: { id: 'pty-terminal:t1' }, shell: { id: 't1', name: 'dev' } }
  ])
  expect(useApp.getState().prefill).toEqual({})
  expect(useApp.getState().terminalsByProject.p1).toEqual([])
})

test('browser tabs, drafts and setup runs stay in the main window', () => {
  expect(canMove(page)).toBe(false)
  expect(canMove({ kind: 'draft', projectId: 'p1' })).toBe(false)
  expect(canMove({ kind: 'creating', id: 'c' })).toBe(false)
  expect(canMove({ kind: 'setup', id: 's1' })).toBe(false)
  expect(canMove(chat)).toBe(true)
})

test('a window that could not open gives everything back', async () => {
  openFails = true
  term.live.add('terminal:t1')
  await moveTabs('p1', [shell], null)
  expect(here()).toContain('terminal:t1')
  expect(term.adopted).toEqual(['terminal:t1'])
})

test('a worktree moves with its open tabs, and only those', async () => {
  const file = { kind: 'preview', id: 'f', target: { sessionId: 's1' }, path: 'a.ts' } as const
  const elsewhere = { ...file, id: 'g', target: { projectId: 'p1' } } as const
  useApp.setState({ layouts: { p1: layoutOf(elsewhere, file, shell) } })
  await moveWorktree('s1', null)
  expect(here()).toEqual(['preview:g'])
  const start = JSON.parse(calls.windowOpen[0][1] as string) as { tab: typeof chat }[]
  expect(start.map((c) => tabKey(c.tab))).toEqual(['session:s1', 'preview:f', 'terminal:t1'])
})

test('taking tabs shows the first and connects its terminal', async () => {
  useApp.setState({ layouts: {}, terminalsByProject: {} })
  const terminal = { id: 'x', running: true, text: '', cols: 80, rows: 24 }
  await take([
    { projectId: 'p1', tab: shell, terminal, shell: { id: 't1', name: 'dev' } },
    { projectId: 'p1', tab: chat, typed: 'more' }
  ])
  expect(here()).toEqual(['terminal:t1', 'session:s1'])
  expect(useApp.getState().layouts.p1.groups[useApp.getState().layouts.p1.focus].active).toBe(
    'terminal:t1'
  )
  expect(term.adopted).toEqual(['terminal:t1'])
  expect(useApp.getState().prefill.s1).toBe('more')
})

test('opening a chat another window has shows it there', async () => {
  useApp.setState({ layouts: { p1: layoutOf(page) } })
  other(chat)
  await useApp.getState().open(chat)
  expect(here()).toEqual(['browser:b1'])
  await vi.waitFor(() => expect(calls.windowShow).toEqual([['w-1']]))
  expect(sent).toContainEqual(['w-1', 'windows://do', { action: 'open', args: [chat] }])
})

test('the main window saves the other windows’ tabs with its own, and takes back a lost one’s', async () => {
  const stop = startWindows()
  useApp.setState({ layouts: { p1: layoutOf(page) } })
  const state = {
    title: 'Shop',
    focused: true,
    running: ['cli:s1'],
    shown: ['session:s1'],
    tabs: [{ projectId: 'p1', tab: chat }]
  }
  listeners.get('windows://tabs')?.({ payload: { from: 'w-1', state } })
  expect(JSON.stringify(calls.layoutsSave.at(-1))).toContain('s1')
  // An agent's terminal there counts as running here too.
  expect(useApp.getState().running['cli:s1']).toBe(true)
  listeners.get('windows://closed')?.({ payload: 'w-1' })
  expect(useWindows.getState().others).toEqual({})
  expect(here()).toEqual(['browser:b1', 'session:s1'])
  expect(useApp.getState().running['cli:s1']).toBe(false)
  stop()
})

test('text for a chat in another window goes there', async () => {
  const stop = startWindows()
  useApp.setState({ layouts: { p1: layoutOf(page) } })
  other(chat)
  useApp.setState({ prefill: { s1: 'look at this' } })
  await vi.waitFor(() =>
    expect(sent).toContainEqual([
      'w-1',
      'windows://typed',
      { id: 's1', text: 'look at this', files: [] }
    ])
  )
  expect(useApp.getState().prefill).toEqual({})
  stop()
})
