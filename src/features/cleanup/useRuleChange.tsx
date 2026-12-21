/**
 * Changing cleanup rules (Phase 4 §6.1.7): a change that would remove worktrees now lists them
 * and asks first; the rules then run at once.
 */
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import * as api from '../../lib/api'
import type { CleanupRules, Worktree } from '../../lib/api'
import { toastError } from '../../lib/toast'

/** The worktrees `rules` would remove; none while cleanup is off. */
async function matching(projectId: string | null, rules: CleanupRules | null) {
  const found = rules ? await api.cleanupScan(projectId, rules) : []
  return found.filter((w) => w.rules.length > 0)
}

/**
 * `change(before, after, save)` saves a change of rules (null = off), asking first when it
 * would remove more than before; `dialog` is that question.
 */
export function useRuleChange(projectId: string | null): {
  change: (
    before: CleanupRules | null,
    after: CleanupRules | null,
    save: () => Promise<unknown>
  ) => Promise<void>
  dialog: ReactNode
} {
  const { t } = useTranslation()
  const [asking, setAsking] = useState<{ list: Worktree[]; go: () => Promise<void> } | null>(null)
  return {
    async change(before, after, save) {
      try {
        const old = new Set((await matching(projectId, before)).map((w) => w.sessionId))
        const list = (await matching(projectId, after)).filter((w) => !old.has(w.sessionId))
        if (list.length === 0) {
          await save()
          return
        }
        setAsking({
          list,
          go: async () => {
            await save()
            await api.cleanupRun()
          }
        })
      } catch (e) {
        toastError(e as api.ApiError)
      }
    },
    dialog: asking && (
      <Dialog open onOpenChange={(o) => !o && setAsking(null)}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>{t('cleanup.confirmTitle')}</DialogTitle>
          <p className="text-[14px] text-muted-foreground">{t('cleanup.confirmBody')}</p>
          <ul className="max-h-60 list-disc overflow-auto pl-5 text-[14px]">
            {asking.list.map((w) => (
              <li key={w.sessionId}>
                {w.title}
                <span className="ml-2 text-faint">{t(`cleanup.rule.${w.rules[0]}`)}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAsking(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                setAsking(null)
                asking.go().catch(toastError)
              }}
            >
              {t('cleanup.confirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }
}
