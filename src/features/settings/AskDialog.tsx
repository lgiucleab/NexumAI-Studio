/** The dialog that asks before something that can't be undone. */
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'

/** A question about something that can't be undone. */
export type Ask = { title: string; body: string; yes: string; run: () => Promise<void> }

/** Asks `ask`; `onClose` runs either way, before its action does. */
export function AskDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent role="alertdialog" aria-describedby={undefined} showCloseButton={false}>
        <DialogTitle>{ask.title}</DialogTitle>
        <p className="text-[14px] text-muted-foreground">{ask.body}</p>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              onClose()
              void ask.run()
            }}
          >
            {ask.yes}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
