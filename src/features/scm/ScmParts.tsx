/**
 * Smaller pieces of the Source Control panel (Orca's): the branch row with
 * the PR link and ahead/behind, and the card a failed commit or push leaves
 * (title, Hook/Lint pill, first lines, Details).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { GitGraphIcon, LoaderCircleIcon, SparklesIcon, XIcon } from 'lucide-react'
import { BranchIcon } from '../../components/icons'
import type { GitStatus, GitTarget, PrInfo } from '../../lib/api'
import { Button } from '../../components/ui/button'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { askToSend, fence } from '../send/send'
import type { PrStep } from './createPr'
import { stepText } from './labels'
import { failureKind, isPushHookFailure } from './rows'

/** The dot color per checks state. */
const DOT = { none: 'bg-faint', pending: 'bg-primary', passing: 'bg-green', failing: 'bg-red' }

/** Branch, then the PR link (its dot is the checks) or Create PR and what it is doing, then ↑/↓. */
export function BranchRow({
  st,
  pr,
  onCreate,
  waits,
  step,
  onGraph,
  onPr
}: {
  st: GitStatus
  pr: PrInfo | null
  onCreate?: () => void
  /** Why Create PR can't run now. */
  waits?: string
  step: PrStep | null
  onGraph: () => void
  onPr: (number: number) => void
}) {
  const { t } = useTranslation()
  const row = (
    <div className="flex items-center gap-1.5 px-3.5 py-1 font-mono text-[13px] text-muted-foreground">
      <BranchIcon />
      <span className="truncate">{st.branch ?? t('changes.detached')}</span>
      {pr ? (
        <Tip label={`${t('scm.pr.link', { n: pr.number })} · ${checksText(t, pr)}`}>
          <button
            type="button"
            onClick={() => onPr(pr.number)}
            className="flex shrink-0 items-center gap-1 underline underline-offset-2 hover:text-foreground"
          >
            <span className={cn('size-1.5 rounded-full', DOT[pr.checks])} />
            {t('scm.pr.link', { n: pr.number })}
          </button>
        </Tip>
      ) : (
        onCreate && (
          <Tip label={waits ?? t('scm.pr.oneClick')}>
            {/* A span keeps the tooltip on a disabled button. */}
            <span className="flex shrink-0" tabIndex={waits ? 0 : -1}>
              <button
                type="button"
                disabled={!!waits}
                onClick={onCreate}
                className="rounded border border-input px-1.5 font-sans text-[11.5px] hover:text-foreground disabled:opacity-40"
              >
                {t('scm.pr.submit')}
              </button>
            </span>
          </Tip>
        )
      )}
      {st.upstream && (
        <span className="flex shrink-0 gap-1.5 text-[12px]">
          <span aria-label={t('scm.ahead', { n: st.ahead })}>
            {t('scm.aheadShort', { n: st.ahead })}
          </span>
          <span aria-label={t('scm.behind', { n: st.behind })}>
            {t('scm.behindShort', { n: st.behind })}
          </span>
        </span>
      )}
      <Tip label={t('graph.title')}>
        <button
          type="button"
          aria-label={t('graph.title')}
          onClick={onGraph}
          className="ml-auto shrink-0 rounded p-0.5 hover:bg-default hover:text-foreground"
        >
          <GitGraphIcon aria-hidden className="size-3.5" />
        </button>
      </Tip>
    </div>
  )
  return (
    <>
      {row}
      <div role="status">
        {step && (
          <p className="flex items-center gap-1.5 px-3.5 pb-1 text-[12.5px] text-muted-foreground">
            <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
            {stepText(t, step)}
          </p>
        )}
      </div>
    </>
  )
}

/** "PR #4 · Checks passed"'s second half. */
function checksText(t: TFunction, pr: PrInfo): string {
  const text = {
    none: t('scm.pr.checks.none'),
    pending: t('scm.pr.checks.pending'),
    passing: t('scm.pr.checks.passing'),
    failing: t('scm.pr.checks.failing')
  }
  return text[pr.checks]
}

/** The card a failed operation leaves: title, Hook/Lint pill, first lines, Try again, Details. */
export function FailureCard({
  op,
  text,
  onDismiss,
  onRetry,
  repo,
  fix
}: {
  op: string | null
  text: string
  onDismiss: () => void
  /** Goes on with a Create PR that stopped. */
  onRetry?: () => void
  /** The repository that failed, when several are listed. */
  repo?: string
  /** Where a refused commit or push was tried and its message, to offer "Fix with AI". */
  fix?: { target: GitTarget; message: string }
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  // A sync pushes too.
  const hooked =
    ['push', 'publish', 'forcePush', 'sync'].includes(op ?? '') && isPushHookFailure(text)
  const kind = op === 'commit' || hooked ? failureKind(text) : null
  const lines = text.split('\n')
  const title =
    op === 'commit'
      ? t('scm.failure.commit')
      : op === 'push' || op === 'publish' || op === 'forcePush'
        ? t('scm.failure.push')
        : op === 'createPr'
          ? t('scm.failure.pr')
          : t('scm.failure.other')
  /** Shows the message about a refused commit or push. */
  const ask = () => {
    if (!fix) {
      return
    }
    const { target, message } = fix
    askToSend({
      title: hooked ? t('ci.pushTitle') : t('ci.hookTitle'),
      hint: t('ci.hookHint'),
      text: [
        hooked ? t('ci.pushPrompt') : t('ci.hookPrompt'),
        target.repo && t('ci.inRepo', { repo: target.repo }),
        !hooked && message.trim() && t('ci.hookMessage', { message: message.trim() }),
        fence('output', text)
      ]
        .filter(Boolean)
        .join('\n\n'),
      target
    })
  }
  return (
    <div className="mx-3 mt-2.5 flex flex-col gap-1 rounded-md border border-red/40 bg-red/5 p-2 text-[12.5px]">
      <div className="flex items-center gap-1.5 font-semibold text-red">
        {[repo, title].filter(Boolean).join(' · ')}
        {kind && (
          <span className="rounded-full border border-red/40 px-1.5 text-[11px] font-normal">
            {kind === 'lint' ? t('scm.failure.lint') : t('scm.failure.hook')}
          </span>
        )}
        <button
          type="button"
          aria-label={t('scm.failure.dismiss')}
          onClick={onDismiss}
          className="ml-auto text-faint hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <pre className="font-mono text-[12px] break-words whitespace-pre-wrap text-red">
        {open ? text : lines.slice(0, 3).join('\n')}
      </pre>
      <div className="flex items-center gap-2.5">
        {(op === 'commit' || hooked) && fix && (
          <Button type="button" variant="outline" size="xs" onClick={ask}>
            <SparklesIcon aria-hidden />
            {t('ci.fix')}
          </Button>
        )}
        {onRetry && (
          <Button type="button" variant="outline" size="xs" onClick={onRetry}>
            {t('scm.failure.retry')}
          </Button>
        )}
        {lines.length > 3 && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="text-[12px] text-muted-foreground underline"
          >
            {open ? t('scm.failure.hide') : t('scm.failure.details')}
          </button>
        )}
      </div>
    </div>
  )
}
