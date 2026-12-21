/**
 * Asks before deleting one or several chats: a parent alone or with its child chats, and
 * whether their worktree folders go too.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import type { Session } from '../../lib/api'
import { useApp } from '../../stores/app'

/** Props: the chats, the child chats that may go too, and how to close. */
type Props = { chats: Session[]; nested?: Session[]; onClose: () => void }

const NONE: Session[] = []

/** The question, open while mounted. */
export function DeleteChats({ chats, nested = NONE, onClose }: Props) {
  const { t } = useTranslation()
  const [removeWorktrees, setRemoveWorktrees] = useState(false)
  const [withChildren, setWithChildren] = useState(false)
  const all = withChildren ? [...chats, ...nested] : chats
  const many = all.length > 1
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>
          {many
            ? t('multi.deleteTitle', { n: all.length })
            : t('chatMenu.deleteTitle', { title: chats[0]?.title })}
        </DialogTitle>
        <p className="text-[14px] text-muted-foreground">
          {many ? t('multi.deleteBody') : t('chatMenu.deleteBody')}
        </p>
        {nested.length > 0 && (
          <div role="radiogroup" aria-label={t('childChats.scope')} className="flex gap-4">
            {[false, true].map((v) => (
              <label key={String(v)} className="flex items-center gap-2 text-[14px]">
                <input
                  type="radio"
                  name="scope"
                  checked={withChildren === v}
                  onChange={() => setWithChildren(v)}
                />
                {v ? t('childChats.with', { n: nested.length }) : t('childChats.this')}
              </label>
            ))}
          </div>
        )}
        {all.some((s) => s.worktreePath && !s.outside) && (
          <label className="flex items-center gap-2 text-[14px]">
            <input
              type="checkbox"
              checked={removeWorktrees}
              onChange={(e) => setRemoveWorktrees(e.target.checked)}
            />
            {many ? t('multi.removeWorktrees') : t('chatMenu.removeWorktree')}
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            autoFocus
            onClick={() => {
              onClose()
              void useApp.getState().deleteSessions(
                all.map((s) => s.id),
                removeWorktrees
              )
            }}
          >
            {t('common.delete')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
