/** Where a pull request stands: what failed, and merging it now or once GitHub lets it. */
import { ChevronDownIcon, SparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import type { GitTarget, MergeMethod, PrAction, PrPage } from '../../lib/api'
import { cn } from '../../lib/cn'
import { ConfirmDialog, type Confirm } from '../scm/ConfirmDialog'
import { methodText } from '../scm/StackMap'
import { useFix } from '../scm/useFix'

/** What the page's parts get. */
export type PartProps = {
  target: GitTarget
  page: PrPage
  busy: boolean
  act: (action: PrAction) => Promise<boolean>
}

/** What is said of it, the most urgent first, with its color. */
function standing(t: TFunction, { pr, merge }: PrPage): [string, string] {
  const failed = pr.runs.filter((r) => r.state === 'failing').length
  if (merge.conflicts) {
    return [t('pr.conflicts', { base: pr.base }), 'bg-red']
  }
  if (failed) {
    return [t('pr.failed', { n: failed }), 'bg-red']
  }
  if (pr.state === 'draft') {
    return [t('pr.draft'), 'bg-faint']
  }
  if (merge.queued) {
    return [t('pr.queued'), 'bg-primary']
  }
  if (merge.ready) {
    return [t('pr.ready'), 'bg-green']
  }
  return [t(pr.checks === 'pending' ? 'pr.running' : 'pr.waiting'), 'bg-primary']
}

/** The bar; nothing once merged or closed. */
export function MergeBar({ target, page, busy, act }: PartProps) {
  const { t } = useTranslation()
  const { pr, merge } = page
  const { reading, fix } = useFix(target, pr)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  if (pr.state === 'merged' || pr.state === 'closed') {
    return null
  }
  const failed = pr.runs.filter((r) => r.state === 'failing')
  const [text, color] = standing(t, page)
  // GitHub merges by itself only what can't be merged yet.
  const automatic = !merge.ready
  const can = automatic ? merge.canAutomatic : true
  const ask = (method: MergeMethod | null) => {
    const how = method ? methodText(t, method) : t('pr.byQueue')
    const at = { n: pr.number, base: pr.base, method: how }
    setConfirm({
      title: t(automatic ? 'pr.confirmAutoTitle' : 'pr.confirmTitle', at),
      text: t(automatic ? 'pr.confirmAuto' : 'pr.confirm', at),
      detail: pr.title,
      careful: true,
      confirm: t(automatic ? 'pr.mergeWhenReady' : 'pr.merge'),
      cancel: t('pr.cancel'),
      run: () => void act({ kind: 'merge', method, automatic, head: merge.head })
    })
  }
  const label = t(automatic ? 'pr.mergeWhenReady' : 'pr.merge')
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 border-y border-border px-3.5 py-2 text-[13px]',
        color === 'bg-red' && 'bg-red/5'
      )}
    >
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', color)} />
      <span className="mr-auto">{text}</span>
      {failed.length > 0 && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={reading}
          onClick={() => void fix(failed)}
        >
          <SparklesIcon aria-hidden />
          {t('ci.fix')}
        </Button>
      )}
      {merge.automatic ? (
        <>
          <span className="text-muted-foreground">{t('pr.automatic')}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void act({ kind: 'stopAutomatic' })}
          >
            {t('pr.stopAutomatic')}
          </Button>
        </>
      ) : merge.queued || !can ? null : merge.queue ? (
        <Button type="button" size="sm" disabled={busy} onClick={() => ask(null)}>
          {label}
        </Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={busy}>
              {label}
              <ChevronDownIcon aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {merge.methods.map((m) => (
              <DropdownMenuItem key={m} onSelect={() => ask(m)}>
                {methodText(t, m)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  )
}
