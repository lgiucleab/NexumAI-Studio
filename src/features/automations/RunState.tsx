/** How a run stands: a dot and a word, and why, when it did not go well. */
import { useTranslation } from 'react-i18next'
import type { AutomationRun, AutomationRunStatus } from '../../lib/api'
import { cn } from '../../lib/cn'
import { errorText } from '../../lib/toast'

const DOT_TONE: Record<AutomationRunStatus, string> = {
  running: 'bg-attention',
  waiting: 'bg-warning',
  done: 'bg-green',
  failed: 'bg-red',
  skipped: 'bg-faint',
  missed: 'bg-faint'
}

/** The reasons with a text of their own (`REASONS` in the backend); others are error codes. */
const REASONS = [
  'limit',
  'cut_off',
  'still_running',
  'check',
  'check_broken',
  'no_account',
  'agent'
]

/** The dot and the words. */
export function RunState({ run }: { run: AutomationRun }) {
  const { t } = useTranslation()
  const { reason } = run
  const why =
    reason === null
      ? null
      : REASONS.includes(reason)
        ? t(`automations.reasons.${reason}`)
        : errorText({ code: reason, message: run.output ?? '' })
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span aria-hidden className={cn('size-[7px] flex-none rounded-full', DOT_TONE[run.status])} />
      <span className={why ? 'flex-none' : 'min-w-0 truncate'}>
        {t(`automations.status.${run.status}`)}
      </span>
      {why && <span className="min-w-0 truncate text-faint">{why}</span>}
    </span>
  )
}
