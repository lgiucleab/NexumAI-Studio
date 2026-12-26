/** The worktree-hooks store: setup on a new worktree, waiting for it, approvals, archive choice. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunPlan, Session } from '../lib/api'

/** Fake backend: replies per command, and the calls made. */
const impl: Record<string, (...a: unknown[]) => unknown> = {}
const calls: Record<string, unknown[][]> = {}
vi.mock('../lib/api', () =>
  Object.fromEntries(
    ['hooksSetupPlan', 'hooksArchivePlan', 'hooksRunSetup', 'hooksApprove', 'hooksGet'].map(
      (name) => [
        name,
        async (...args: unknown[]) => {
          ;(calls[name] ??= []).push(args)
          return impl[name]?.(...args)
        }
      ]
    )
  )
)

/** Fake terminal registry: starts run the opener; `exit` plays a program ending. */
let listener: (key: string, running: boolean, code?: number | null) => void = () => {}
const started: string[] = []
vi.mock('../features/terminals/registry', () => ({
  terminals: {
    start: async (key: string, open: (c: number, r: number, ch: unknown) => Promise<string>) => {
      started.push(key)
      await open(80, 24, {})
      listener(key, true)
    },
    subscribe: (fn: typeof listener) => {
      listener = fn
      return () => {}
    }
  }
}))

/** Fake app store: what was opened, activated and sent. */
const app = {
  opened: [] as unknown[],
  behind: [] as unknown[],
  sent: [] as [unknown, string][],
  projects: [{ id: 'p1', name: 'demo-app', path: '/code/demo', createdAt: 0 }]
}
vi.mock('./app', () => ({
  useApp: {
    getState: () => ({
      projects: app.projects,
      open: async (c: unknown) => void app.opened.push(c),
      openBehind: (projectId: string, key: string, c: unknown) =>
        void app.behind.push([projectId, key, c]),
      send: async (target: unknown, text: string) => {
        app.sent.push([target, text])
        return true
      }
    })
  }
}))

const { useHooks } = await import('./hooks')

const session = { id: 's1', projectId: 'p1', worktreePath: '/wt/s1' } as Session
/** A setup plan; `over` changes fields. */
function plan(over: Partial<RunPlan> = {}): RunPlan {
  return {
    plan: { script: 'bun install', fileScript: 'bun install', hash: 'h1' },
    trusted: true,
    changed: false,
    policy: 'run',
    wait: false,
    fileName: 'nexum.yaml',
    ...over
  }
}

beforeEach(() => {
  for (const k of Object.keys(impl)) {
    delete impl[k]
  }
  for (const k of Object.keys(calls)) {
    delete calls[k]
  }
  started.length = 0
  app.opened.length = 0
  app.behind.length = 0
  app.sent.length = 0
  useHooks.setState({ setup: {}, pending: {}, trust: null, views: {} })
})

describe('runSetup', () => {
  it('does nothing without a setup script or a worktree', async () => {
    impl.hooksSetupPlan = () => null
    expect(await useHooks.getState().runSetup(session, null)).toBe(false)
    expect(await useHooks.getState().runSetup({ ...session, worktreePath: null }, true)).toBe(false)
    expect(started).toEqual([])
  })

  it('runs a trusted script in a Setup tab beside the chat, keeping the chat in front', async () => {
    impl.hooksSetupPlan = () => plan()
    expect(await useHooks.getState().runSetup(session, null)).toBe(false)
    expect(started).toEqual(['setup:s1'])
    expect(calls.hooksRunSetup[0][0]).toBe('s1')
    expect(calls.hooksRunSetup[0][1]).toBeNull()
    expect(app.opened).toEqual([])
    expect(app.behind).toEqual([['p1', 'session:s1', { kind: 'setup', id: 's1' }]])
    expect(useHooks.getState().setup.s1).toEqual({ state: 'running' })
  })

  it('follows the composer box, else the policy: skip does not run', async () => {
    impl.hooksSetupPlan = () => plan({ policy: 'skip' })
    await useHooks.getState().runSetup(session, null)
    expect(started).toEqual([])
    await useHooks.getState().runSetup(session, true)
    expect(started).toEqual(['setup:s1'])
  })

  it("asks before an unapproved repo script: Run once passes its hash, Don't run skips", async () => {
    impl.hooksSetupPlan = () => plan({ trusted: false })
    const run = useHooks.getState().runSetup(session, null)
    await vi.waitFor(() => expect(useHooks.getState().trust).not.toBeNull())
    expect(useHooks.getState().trust).toMatchObject({
      kind: 'setup',
      project: 'demo-app',
      fileName: 'nexum.yaml',
      script: 'bun install',
      changed: false
    })
    useHooks.getState().answer('once')
    await run
    expect(calls.hooksRunSetup[0][1]).toBe('h1')
    expect(useHooks.getState().trust).toBeNull()

    started.length = 0
    const skipped = useHooks.getState().runSetup(session, null)
    await vi.waitFor(() => expect(useHooks.getState().trust).not.toBeNull())
    useHooks.getState().answer('skip')
    expect(await skipped).toBe(false)
    expect(started).toEqual([])
  })

  it('Always trust approves the project before running', async () => {
    impl.hooksSetupPlan = () => plan({ trusted: false })
    const run = useHooks.getState().runSetup(session, null)
    await vi.waitFor(() => expect(useHooks.getState().trust).not.toBeNull())
    useHooks.getState().answer('trust')
    await run
    expect(calls.hooksApprove).toEqual([['p1', null, true]])
    expect(calls.hooksRunSetup[0][1]).toBeNull()
  })
})

describe('waiting for setup', () => {
  it('holds the first message until setup ends well, then sends it', async () => {
    impl.hooksSetupPlan = () => plan({ wait: true })
    expect(await useHooks.getState().runSetup(session, null)).toBe(true)
    useHooks.getState().hold('s1', 'fix the bug', [])
    expect(app.sent).toEqual([])
    listener('setup:s1', false, 0)
    await vi.waitFor(() => expect(app.sent).toEqual([[{ sessionId: 's1' }, 'fix the bug']]))
    expect(useHooks.getState().setup.s1).toEqual({ state: 'done', code: 0 })
    expect(useHooks.getState().pending.s1).toBeUndefined()
  })

  it('keeps the message when setup fails, until Start anyway', async () => {
    impl.hooksSetupPlan = () => plan({ wait: true })
    await useHooks.getState().runSetup(session, null)
    useHooks.getState().hold('s1', 'fix the bug', [])
    listener('setup:s1', false, 1)
    expect(useHooks.getState().setup.s1).toEqual({ state: 'failed', code: 1 })
    expect(app.sent).toEqual([])
    await useHooks.getState().startAnyway('s1')
    expect(app.sent).toEqual([[{ sessionId: 's1' }, 'fix the bug']])
    expect(useHooks.getState().pending.s1).toBeUndefined()
  })

  it('a setup stopped by the user counts as failed', () => {
    useHooks.setState({ setup: { s1: { state: 'running' } } })
    listener('setup:s1', false)
    expect(useHooks.getState().setup.s1.state).toBe('failed')
  })
})

describe('archiveChoice', () => {
  it('runs nothing without an archive script, a trusted one as is', async () => {
    impl.hooksArchivePlan = () => null
    expect(await useHooks.getState().archiveChoice('s1', 'p1')).toEqual({
      runArchive: false,
      approvedOnce: null
    })
    impl.hooksArchivePlan = () => plan()
    expect(await useHooks.getState().archiveChoice('s1', 'p1')).toEqual({
      runArchive: true,
      approvedOnce: null
    })
  })

  it('asks before an unapproved one: once, trust or skip', async () => {
    impl.hooksArchivePlan = () => plan({ trusted: false, changed: true })
    const ask = async (choice: 'once' | 'trust' | 'skip') => {
      const r = useHooks.getState().archiveChoice('s1', 'p1')
      await vi.waitFor(() => expect(useHooks.getState().trust).not.toBeNull())
      expect(useHooks.getState().trust).toMatchObject({ kind: 'archive', changed: true })
      useHooks.getState().answer(choice)
      return r
    }
    expect(await ask('once')).toEqual({ runArchive: true, approvedOnce: 'h1' })
    expect(await ask('skip')).toEqual({ runArchive: false, approvedOnce: null })
    expect(await ask('trust')).toEqual({ runArchive: true, approvedOnce: null })
    expect(calls.hooksApprove).toEqual([['p1', null, true]])
  })
})
