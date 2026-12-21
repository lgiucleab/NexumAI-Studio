/**
 * "Branches kept" (Phase 4 §6.1.7): the branches that stayed when their worktrees were removed,
 * because they have commits their base lacks. Nothing is ticked for the user.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import * as api from '../../lib/api'
import type { KeptBranch } from '../../lib/api'
import { daysAgo } from '../../lib/format'
import { toastError } from '../../lib/toast'
import { useCleanup } from '../../stores/cleanup'

/** The dialog listing `kept`. */
export function BranchesKept({ kept }: { kept: KeptBranch[] }) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<KeptBranch[]>([])
  const close = () => useCleanup.getState().review(null)
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{t('cleanup.kept.title')}</DialogTitle>
        <p className="text-[14px] text-muted-foreground">{t('cleanup.kept.body')}</p>
        <ul className="flex max-h-[45vh] flex-col overflow-auto rounded-lg border border-border">
          {kept.map((b) => (
            <li key={`${b.repo}:${b.name}`} className="border-b border-border last:border-b-0">
              <label className="flex items-center gap-2.5 px-2.5 py-2 hover:bg-default/60">
                <Checkbox
                  aria-label={b.name}
                  checked={picked.includes(b)}
                  onCheckedChange={(on) =>
                    setPicked(on === true ? [...picked, b] : picked.filter((x) => x !== b))
                  }
                />
                <span className="min-w-0">
                  <span className="block truncate font-mono text-[13px]">{b.name}</span>
                  <span className="block text-[12.5px] text-faint">
                    {[
                      t('cleanup.kept.commits', { n: b.commits, base: b.base }),
                      daysAgo(b.committedAt)
                    ].join(' · ')}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={close}>
            {t('cleanup.kept.keep')}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={picked.length === 0}
            onClick={() => {
              close()
              void api.branchesDelete(picked).catch(toastError)
            }}
          >
            {t('cleanup.kept.delete')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
