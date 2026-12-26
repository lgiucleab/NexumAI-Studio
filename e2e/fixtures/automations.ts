/** The mocked backend's automations: one with runs, and one that is paused. */
import { emit } from '@tauri-apps/api/event'
import type { Automation, AutomationRun, AutomationSetup } from '../../src/lib/api'
import { account, project, session } from './data'

const HOUR = 3_600_000
const setup: AutomationSetup = {
  name: 'Weekday repo audit',
  prompt: 'Check dependency updates and failing tests.',
  projectId: project.id,
  accountId: account.id,
  permissionMode: null,
  worktree: true,
  precheck: 'git fetch',
  schedule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0',
  enabled: true,
  whileClosed: false,
  graceMinutes: 720
}

/** One run of the first automation, `ago` hours back. */
const run = (id: string, ago: number, more: Partial<AutomationRun>): AutomationRun => ({
  id,
  automationId: 'auto-1',
  dueAt: Date.now() - ago * HOUR,
  endedAt: Date.now() - ago * HOUR + 254_000,
  manual: false,
  status: 'done',
  reason: null,
  output: null,
  sessionId: null,
  ...more
})

let runs: AutomationRun[] = [
  run('run-3', 2, { sessionId: session.id }),
  run('run-2', 26, { status: 'skipped', reason: 'check', output: 'nothing new' }),
  run('run-1', 50, { status: 'missed' })
]
let list: Automation[] = [
  { id: 'auto-1', setup, nextRunAt: Date.now() + 20 * HOUR, lastRun: null },
  {
    id: 'auto-2',
    setup: { ...setup, name: 'Dependency updates', schedule: '0 9 1 * *', enabled: false },
    nextRunAt: Date.now() + 200 * HOUR,
    lastRun: null
  }
]

/** Runs `change`, then tells the app as the backend does. */
const changed = (change: () => void) => {
  change()
  void emit('automations://changed')
  return null
}

/** The automations' commands. */
export const automationReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  automations_list: () =>
    list.map((a) => ({ ...a, lastRun: runs.find((r) => r.automationId === a.id) ?? null })),
  automations_runs: ({ id }) => runs.filter((r) => r.automationId === id),
  automations_next: ({ schedule }) => (schedule === 'never' ? null : Date.now() + HOUR),
  automations_save: ({ id, setup: next }) => {
    const made: Automation = {
      id: (id as string | null) ?? `auto-${list.length + 1}`,
      setup: next as AutomationSetup,
      nextRunAt: Date.now() + HOUR,
      lastRun: null
    }
    changed(() => (list = [...list.filter((a) => a.id !== made.id), made]))
    return made
  },
  automations_set_enabled: ({ id, on }) =>
    changed(() => {
      list = list.map((a) => (a.id === id ? { ...a, setup: { ...a.setup, enabled: !!on } } : a))
    }),
  automations_remove: ({ id }) => changed(() => (list = list.filter((a) => a.id !== id))),
  automations_run: ({ id }) =>
    changed(() => {
      const now = { automationId: String(id), status: 'running', endedAt: null, manual: true }
      runs = [run('run-now', 0, now as Partial<AutomationRun>), ...runs]
    })
}
