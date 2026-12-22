/**
 * A pull request's checks (Phase 4 §6.4.1): each failed one with its log and "Fix with AI", and
 * the others as one line that opens.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ChevronRightIcon, SparklesIcon } from 'lucide-react'
import { Button } from '../../components/ui/button'
import * as api from '../../lib/api'
import type { ApiError, CheckRun, GitTarget, PrInfo } from '../../lib/api'
import { cn } from '../../lib/cn'
import { toastError } from '../../lib/toast'
import { DOT, duration } from '../chat/format'
import { fullName, useFix } from './useFix'

/** A check's color. */
const COLOR = { none: 'bg-faint', pending: 'bg-primary', passing: 'bg-green', failing: 'bg-red' }

/** How long it ran, once it ended. */
function took(r: CheckRun): string | null {
  const ms = Date.parse(r.completedAt ?? '') - Date.parse(r.startedAt ?? '')
  return ms >= 0 ? duration(ms) : null
}

/** The checks. `onChange` runs after one was started again. */
export function Checks({
  target,
  pr,
  onChange
}: {
  target: GitTarget
  pr: PrInfo
  onChange: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<string | null>(null)
  const [rest, setRest] = useState(false)
  const { logs, reading, log, fix } = useFix(target, pr)
  const [starting, setStarting] = useState(false)
  const busy = reading || starting
  const failed = pr.runs.filter((r) => r.state === 'failing')
  const others = pr.runs.filter((r) => r.state !== 'failing')
  if (pr.runs.length === 0) {
    return null
  }
  const count = (state: CheckRun['state']) => others.filter((r) => r.state === state).length
  const summary = [
    count('passing') && t('ci.passed', { n: count('passing') }),
    count('pending') && t('ci.running', { n: count('pending') }),
    count('none') && t('ci.skipped', { n: count('none') })
  ].filter(Boolean)

  /** Runs a job again. */
  async function again(url: string) {
    setStarting(true)
    try {
      await api.scmCheckRerun(target, url)
      onChange()
    } catch (e) {
      toastError(e as ApiError)
    } finally {
      setStarting(false)
    }
  }

  return (
    <section
      aria-label={t('ci.checks')}
      className="mx-3 my-1.5 flex flex-col rounded-lg border border-input py-1 text-[13px]"
    >
      {failed.map((r) => {
        const key = r.url ?? fullName(r)
        const shown = open === key
        const text = r.job && r.url ? logs[r.url] : null
        return (
          <div key={key} className="flex flex-col">
            <div className="flex items-center gap-1.5 pr-2">
              <button
                type="button"
                aria-expanded={shown}
                onClick={() => {
                  setOpen(shown ? null : key)
                  if (!shown) {
                    void log(r)
                  }
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2.5 text-left"
              >
                <Row run={r} t={t} />
                <ChevronRightIcon
                  aria-hidden
                  className={cn('size-3.5 shrink-0 text-faint', shown && 'rotate-90')}
                />
              </button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => void fix([r])}
              >
                <SparklesIcon aria-hidden />
                {t('ci.fix')}
              </Button>
            </div>
            {shown && (
              <div className="flex flex-col gap-1.5 px-2.5 pb-1.5">
                <pre className="max-h-56 overflow-auto rounded-md bg-default p-2 font-mono text-[12px] break-words whitespace-pre-wrap">
                  {text ?? (text === null ? t('ci.noLog') : t('ci.loadingLog'))}
                </pre>
                <div className="flex gap-1.5">
                  {r.job && r.url && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={busy}
                      onClick={() => void again(r.url!)}
                    >
                      {t('ci.again')}
                    </Button>
                  )}
                  {r.url && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => void api.openLink(r.url!)}
                    >
                      {r.job ? t('ci.open') : t('ci.openPage')}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
      {failed.length > 1 && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => void fix(failed)}
          className="mx-2.5 my-1 self-start"
        >
          <SparklesIcon aria-hidden />
          {t('ci.fixAll')}
        </Button>
      )}
      {others.length > 0 && (
        <button
          type="button"
          aria-expanded={rest}
          onClick={() => setRest(!rest)}
          className="flex items-center gap-1.5 px-2.5 py-1 text-left text-[12.5px] text-muted-foreground"
        >
          <span className="min-w-0 flex-1 truncate">{summary.join(DOT)}</span>
          <ChevronRightIcon
            aria-hidden
            className={cn('size-3.5 shrink-0 text-faint', rest && 'rotate-90')}
          />
        </button>
      )}
      {rest &&
        others.map((r) => (
          <div key={r.url ?? fullName(r)} className="flex items-center gap-1.5 px-2.5 py-0.5">
            <Row run={r} t={t} />
          </div>
        ))}
    </section>
  )
}

/** One check: its color, name and time. */
function Row({ run, t }: { run: CheckRun; t: TFunction }) {
  const label = {
    none: t('ci.state.none'),
    pending: t('ci.state.pending'),
    passing: t('ci.state.passing'),
    failing: t('ci.state.failing')
  }
  return (
    <>
      <span className="min-w-0 truncate" title={fullName(run)}>
        {run.name}
      </span>
      <span
        role="img"
        aria-label={label[run.state]}
        className={cn('-order-1 size-1.5 shrink-0 rounded-full', COLOR[run.state])}
      />
      <span className="ml-auto shrink-0 font-mono text-[12px] text-faint">{took(run)}</span>
    </>
  )
}
