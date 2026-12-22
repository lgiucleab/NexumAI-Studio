/**
 * "Fix with AI" for failed checks: their logs, read once, and the message about them, which the
 * user sees before an agent does.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import * as api from '../../lib/api'
import type { CheckRun, GitTarget, PrInfo } from '../../lib/api'
import { askToSend, fence } from '../send/send'

/** How many logs one message takes, and how many lines of each (Orca's numbers). */
const LOGS = 5
const LINES = 150

/** "CI / test". */
export const fullName = (r: CheckRun) => [r.workflow, r.name].filter(Boolean).join(' / ')

/** The message about failed checks, their logs included. */
function fixPrompt(
  t: TFunction,
  pr: PrInfo,
  repo: string | undefined,
  failed: { run: CheckRun; log: string | null }[]
): string {
  return [
    t('ci.prompt', { n: pr.number, title: pr.title }),
    ...(repo ? [t('ci.inRepo', { repo })] : []),
    ...failed.map(({ run, log }) =>
      [fullName(run), run.url, log && fence('log', log.split('\n').slice(-LINES).join('\n'))]
        .filter(Boolean)
        .join('\n')
    )
  ].join('\n\n')
}

/** The logs read so far (by address; null = there is none), reading one, and the message. */
export function useFix(target: GitTarget, pr: PrInfo) {
  const { t } = useTranslation()
  const [logs, setLogs] = useState<Record<string, string | null>>({})
  const [reading, setReading] = useState(false)

  /** A failed check's log, read once. */
  async function log(run: CheckRun): Promise<string | null> {
    if (!run.job || !run.url) {
      return null
    }
    const known = logs[run.url]
    if (known !== undefined) {
      return known
    }
    const text = (await api.scmCheckLog(target, run.url).catch(() => null)) || null
    setLogs((s) => ({ ...s, [run.url!]: text }))
    return text
  }

  /** Reads the logs, then shows the message. */
  async function fix(runs: CheckRun[]) {
    setReading(true)
    const read = await Promise.all(
      runs.map(async (run, i) => ({ run, log: i < LOGS ? await log(run) : null }))
    )
    setReading(false)
    askToSend({
      title: t('ci.fixTitle'),
      hint: t('ci.fixHint'),
      text: fixPrompt(t, pr, target.repo, read),
      target
    })
  }
  return { logs, reading, log, fix }
}
