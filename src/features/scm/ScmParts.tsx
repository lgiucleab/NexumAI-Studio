/**
 * Smaller pieces of the Changes panel: what runs now, the pull request's card, and the card a failed commit or push leaves
 * (title, Hook/Lint pill, first lines, Details).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { LoaderCircleIcon, SparklesIcon, XIcon } from 'lucide-react'
import { openLink, type GitTarget, type PrInfo } from '../../lib/api'
import { Button } from '../../components/ui/button'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { askToSend, fence } from '../send/send'
import type { PrStep } from './createPr'
import { stepText } from './labels'
import { failureKind, isPushHookFailure } from './rows'
import { isOpen } from './useScm'

/** The dot color per checks state. */
const DOT = { none: 'bg-faint', pending: 'bg-primary', passing: 'bg-green', failing: 'bg-red' }

/** What Create PR, or a save that writes its own text, is doing. */
export function StepLine({ step }: { step: PrStep | null }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="flex-none">
      {step && (
        <p className="flex items-center gap-1.5 px-3 pb-1 text-[13px] text-muted-foreground">
          <LoaderCircleIcon aria-hidden className="size-3.5 animate-spin" />
          {stepText(t, step)}
        </p>
      )}
    </div>
  )
}

/** The branch's pull request: how it is doing, opened here or on its site; or a way to create it. */
export function PrCard({
  pr,
  onCreate,
  waits,
  onPr
}: {
  pr: PrInfo | null
  onCreate?: () => void
  /** Why it can't be created now. */
  waits?: string
  onPr: (number: number) => void
}) {
  const { t } = useTranslation()
  if (!pr && !onCreate) {
    return null
  }
  return (
    <div className="mx-3 my-1.5 flex flex-none flex-col items-start gap-2 rounded-lg border border-input p-2.5 text-[13px]">
      {pr && (
        <>
          <div className="flex w-full items-center gap-2">
            <button
              type="button"
              onClick={() => onPr(pr.number)}
              className="h-6 min-w-0 truncate rounded-sm font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring"
            >
              {t('scm.pr.card', { n: pr.number })}
            </button>
            <span className="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground">
              <span aria-hidden className={cn('size-1.5 rounded-full', DOT[pr.checks])} />
              {isOpen(pr) ? checksText(t, pr) : stateText(t, pr)}
            </span>
          </div>
          <Button type="button" variant="outline" size="xs" onClick={() => void openLink(pr.url)}>
            {pr.url.startsWith('https://github.com/') ? t('scm.pr.onGithub') : t('scm.pr.onWeb')}
          </Button>
        </>
      )}
      {onCreate && (
        <Tip label={waits ?? t('scm.pr.oneClick')}>
          {/* A span keeps the tooltip on a disabled button. */}
          <span className="flex" tabIndex={waits ? 0 : -1}>
            <Button type="button" variant="outline" size="xs" disabled={!!waits} onClick={onCreate}>
              {t('scm.pr.submit')}
            </Button>
          </span>
        </Tip>
      )}
    </div>
  )
}

/** A pull request that is over, or closed. */
function stateText(t: TFunction, pr: PrInfo): string {
  return pr.state === 'merged' ? t('scm.pr.state.merged') : t('scm.pr.state.closed')
}

/** Its checks, in words. */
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
    <div className="mx-3 my-1.5 flex flex-none flex-col gap-1 rounded-md border border-red/40 bg-red/5 p-2 text-[13px]">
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
          className="ml-auto grid size-6 flex-none place-items-center rounded text-faint hover:text-foreground"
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
