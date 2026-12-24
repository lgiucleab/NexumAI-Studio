/**
 * Confirms deleting a session's worktree: says what is lost (uncommitted
 * and unpushed work, the branch, resuming the conversation) before it goes.
 */
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '../../components/ui/dialog'
import { useApp } from '../../stores/app'

/** Props: the session and branch, and the dialog's open state. */
type Props = {
  sessionId: string
  branch: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Delete / Cancel; deleting calls the store and closes. */
export function DeleteWorktreeDialog({ sessionId, branch, open, onOpenChange }: Props) {
  const { t } = useTranslation()
  const deleteWorktree = useApp((s) => s.deleteWorktree)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{t('changes.deleteTitle')}</DialogTitle>
        <DialogDescription>{t('changes.deleteText', { branch })}</DialogDescription>
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="outline" size="sm">
              {t('changes.cancel')}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            size="sm"
            type="button"
            onClick={() => {
              onOpenChange(false)
              void deleteWorktree(sessionId)
            }}
          >
            {t('changes.delete')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
