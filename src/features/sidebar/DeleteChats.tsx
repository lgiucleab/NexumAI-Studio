/**
 * Asks before deleting one or several chats: a parent alone or with its child chats, and
 * whether their worktree folders go too. Worktrees with work that exists nowhere else are named
 * and asked about again before anything is deleted.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import * as api from '../../lib/api'
import type { ApiError, Session } from '../../lib/api'
import { toastError } from '../../lib/toast'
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
  const [checking, setChecking] = useState(false)
  // The chats whose worktrees would lose work, with how many changes (null = unknown).
  const [losing, setLosing] = useState<[string, number | null][]>([])
  const asking = losing.length > 0
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])
  /** Deletes them, unless work would be lost and that was not asked yet. */
  const remove = async () => {
    const ids = all.map((s) => s.id)
    if (removeWorktrees && !asking) {
      setChecking(true)
      try {
        const found = await api.cleanupLosing(ids)
        // Closed meanwhile: that was a no.
        if (!open.current) {
          return
        }
        if (found.length > 0) {
          setLosing(found)
          return
        }
      } catch (e) {
        toastError(e as ApiError)
        return
      } finally {
        setChecking(false)
      }
    }
    onClose()
    void useApp.getState().deleteSessions(ids, removeWorktrees)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>
          {many
            ? t('multi.deleteTitle', { n: all.length })
            : t('chatMenu.deleteTitle', { title: chats[0]?.title })}
        </DialogTitle>
        {asking ? (
          <div role="alert" className="flex flex-col gap-2 text-[14px]">
            <p>{t('chatMenu.loseTitle')}</p>
            <ul className="max-h-60 list-disc overflow-auto pl-5">
              {losing.map(([id, n]) => (
                <li key={id}>
                  {all.find((s) => s.id === id)?.title}
                  <span className="ml-2 text-caution">
                    {n === null ? t('chatMenu.loseUnknown') : t('cleanup.tag.changes', { n })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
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
          </>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => (asking ? setLosing([]) : onClose())}>
            {t('common.cancel')}
          </Button>
          {/* A button of its own when asked again: Enter once more must not say yes. */}
          <Button
            key={String(asking)}
            variant="destructive"
            size="sm"
            autoFocus={!asking}
            disabled={checking}
            onClick={() => void remove()}
          >
            {t(asking ? 'cleanup.loseConfirm' : 'common.delete')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
