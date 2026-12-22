/**
 * The stack a pull request is in (Phase 4 §6.4.3): the ones above and below it, and "Merge
 * through" this one, which asks first and names what goes in.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { Button } from '../../components/ui/button'
import { Tip } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import type { ApiError, GitTarget, MergeMethod, PrInfo, PrStack, StackEntry } from '../../lib/api'
import { cn } from '../../lib/cn'
import { toastError } from '../../lib/toast'
import { ConfirmDialog, type Confirm } from './ConfirmDialog'

/** A status's color. */
const COLOR: Record<StackEntry['status'], string> = {
  merged: 'bg-primary',
  closed: 'bg-red',
  draft: 'bg-faint',
  conflicts: 'bg-red',
  checksFailed: 'bg-red',
  checksPending: 'bg-primary',
  changesRequested: 'bg-red',
  reviewNeeded: 'bg-faint',
  approved: 'bg-green',
  open: 'bg-green'
}

/** What stops a merge whatever the repository's rules are; GitHub judges the rest. */
const BLOCKS = new Set<StackEntry['status']>(['closed', 'draft', 'conflicts'])

/** A status in words. */
function statusText(t: TFunction, status: StackEntry['status']): string {
  return {
    merged: t('stack.status.merged'),
    closed: t('stack.status.closed'),
    draft: t('stack.status.draft'),
    conflicts: t('stack.status.conflicts'),
    checksFailed: t('stack.status.checksFailed'),
    checksPending: t('stack.status.checksPending'),
    changesRequested: t('stack.status.changesRequested'),
    reviewNeeded: t('stack.status.reviewNeeded'),
    approved: t('stack.status.approved'),
    open: t('stack.status.open')
  }[status]
}

/** GitHub's name for a way of merging. */
export function methodText(t: TFunction, method: MergeMethod): string {
  return {
    merge: t('stack.method.merge'),
    squash: t('stack.method.squash'),
    rebase: t('stack.method.rebase')
  }[method]
}

/** The stack, or nothing when the pull request is in none. */
export function StackMap({
  target,
  pr,
  onChange
}: {
  target: GitTarget
  pr: PrInfo
  onChange: () => void
}) {
  const { t } = useTranslation()
  const [stack, setStack] = useState<PrStack | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const { number, state, checks } = pr
  const load = useCallback(
    () =>
      api.scmStack(target, number).then(setStack, () => {
        // What was read stays.
      }),
    [target, number]
  )
  // Read again when what is known of this one changes.
  useEffect(() => void load(), [load, state, checks])

  const at = stack?.entries.findIndex((e) => e.number === number) ?? -1
  if (!stack || at === -1) {
    return null
  }
  const through = stack.entries.slice(0, at + 1).filter((e) => e.status !== 'merged')
  const blocked = through.find((e) => BLOCKS.has(e.status))

  /** Merges, once confirmed. */
  async function merge({ queue, method }: PrStack) {
    setBusy(true)
    try {
      const done = await api.scmStackMerge(target, number, queue, method)
      if (!done) {
        toast.info(t('stack.slow'))
      } else {
        toast.success(queue ? t('stack.queued') : t('stack.merged', { n: number }))
      }
    } catch (e) {
      toastError(e as ApiError)
    } finally {
      setBusy(false)
      onChange()
      await load()
    }
  }

  return (
    <section
      aria-label={t('stack.title')}
      className="mx-3 my-1.5 flex flex-col rounded-lg border border-input py-1.5 text-[13px]"
    >
      <div className="flex items-baseline gap-2 px-2.5 pb-1">
        <span className="font-semibold">{t('stack.title')}</span>
        <span className="truncate text-[12px] text-faint">
          {t('stack.place', { n: at + 1, of: stack.entries.length, base: stack.base })}
        </span>
      </div>
      {stack.entries.toReversed().map((e) => (
        <button
          key={e.number}
          type="button"
          aria-current={e.number === number || undefined}
          onClick={() => void api.openLink(e.url)}
          className={cn(
            'flex items-center gap-1.5 px-2.5 py-1 text-left hover:bg-default',
            e.number === number && 'bg-default/60'
          )}
        >
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', COLOR[e.status])} />
          <span className="shrink-0 font-mono text-[12px]">
            {t('stack.number', { n: e.number })}
          </span>
          <span className="min-w-0 flex-1 truncate">{e.title}</span>
          <span className="shrink-0 text-[12px] text-faint">
            {e.number === number ? t('stack.this') : statusText(t, e.status)}
          </span>
        </button>
      ))}
      {through.length > 0 && (
        <Tip
          label={
            blocked
              ? t('stack.blocked', {
                  pr: `#${blocked.number}`,
                  status: statusText(t, blocked.status)
                })
              : stack.queue
                ? t('stack.confirmQueue', { base: stack.base })
                : methodText(t, stack.method)
          }
        >
          <span tabIndex={blocked ? 0 : -1} className="mx-2.5 mt-1.5 flex">
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="flex-1"
              disabled={busy || blocked !== undefined}
              onClick={() =>
                setConfirm({
                  title: t('stack.confirmTitle', { n: number }),
                  text: stack.queue
                    ? t('stack.confirmQueue', { base: stack.base })
                    : t('stack.confirmMerge', {
                        base: stack.base,
                        method: methodText(t, stack.method)
                      }),
                  detail: through.map((e) => `#${e.number} ${e.title}`).join('\n'),
                  careful: true,
                  confirm: t('stack.confirm'),
                  cancel: t('stack.cancel'),
                  run: () => void merge(stack)
                })
              }
            >
              {busy ? t('stack.merging') : t('stack.merge', { n: number, prs: through.length })}
            </Button>
          </span>
        </Tip>
      )}
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </section>
  )
}
