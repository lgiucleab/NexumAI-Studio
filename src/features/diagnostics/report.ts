/**
 * The app's own log for people: each problem as a sentence, and the text of a report. A report is
 * in English, since the app's makers read it, and names no computer, folder, project or account.
 */
import i18n from '../../i18n'
import type { Diagnostics } from '../../lib/api'
import { useHosts } from '../../stores/hosts'
import { useSetup } from '../../stores/setup'

/** Nexum's repository: the docs (README), the issue tracker and the releases. */
export const REPO = 'https://github.com/lgiucleab/NexumAI-Studio'

/** Every agent, as this device has it. */
const agents = () => Object.values(useSetup.getState().agents)

/** The agent whose program is `binary`. */
function agentName(binary: string): string {
  const agent = agents().find((a) => a.binary === binary)
  return agent ? i18n.t(`clients.${agent.client}`) : binary
}

/** What a line of the log (`src-tauri/src/app_log.rs`) says, in the user's language. */
export function problemText(line: string): string {
  if (line.startsWith('crash ')) {
    return i18n.t('diagnostics.crash')
  }
  const [, ended, code] = /^(\S+) ended ?(-?\d+)?$/.exec(line) ?? []
  if (ended) {
    const name = agentName(ended)
    return code
      ? i18n.t('diagnostics.ended', { name, code })
      : i18n.t('diagnostics.endedPlain', { name })
  }
  const [, old] = /^(\S+) update failed$/.exec(line) ?? []
  if (old) {
    return i18n.t('diagnostics.notUpdated', { name: agentName(old) })
  }
  const [, lost] = /^ssh lost (\d+)$/.exec(line) ?? []
  if (lost) {
    // The log has the start of the computer's id, not its name.
    const row = useHosts
      .getState()
      .list?.find((h) => Number.parseInt(h.host.id.slice(0, 4), 16) === Number(lost))
    return row
      ? i18n.t('diagnostics.lost', { name: row.host.name })
      : i18n.t('diagnostics.lostOther')
  }
  if (line.startsWith('phone relay ')) {
    return i18n.t('diagnostics.phone')
  }
  const error = line.split(' ').find((w) => w.includes('.') && i18n.exists(`errors.${w}`))
  return error ? i18n.t(`errors.${error}`) : line
}

/** The text that "Copy report" copies. */
export function report({ system, problems }: Diagnostics): string {
  const versions = agents()
    .filter((a) => a.installed)
    .map((a) => `${a.binary} ${a.version ?? '?'}`)
  return [system, versions.join(' · '), ...problems.slice(-20)].filter(Boolean).join('\n')
}

/** The text about a crash, from what the log has of it: `<file>:<line> <message>`. */
export function crashReport(system: string, crash: string): string {
  const [place, ...message] = crash.split(' ')
  const said = message.join(' ').trim()
  return [system, `Closed at: ${place}`, ...(said ? [`Message: ${said}`] : [])].join('\n')
}
