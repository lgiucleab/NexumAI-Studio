/** Asks whether a host that is new here shows the right key (Phase 4 §6.8.2). */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { useHosts } from '../../stores/hosts'

/** The question, while there is one. */
export function TrustDialog() {
  const { t } = useTranslation()
  const asking = useHosts((s) => s.asking)
  const { connect, dismiss } = useHosts.getState()
  if (!asking) {
    return null
  }
  return (
    <Dialog open onOpenChange={(o) => !o && dismiss()}>
      <DialogContent role="alertdialog" aria-describedby={undefined} showCloseButton={false}>
        <DialogTitle>{t('ssh.trustTitle', { name: asking.name })}</DialogTitle>
        <p className="text-[14px] text-muted-foreground">{t('ssh.trustBody')}</p>
        <code className="rounded-md bg-panel-field px-3 py-2 font-mono text-[13px] break-all select-text">
          {asking.fingerprint}
        </code>
        <p className="text-[13px] text-faint">{t('ssh.trustLater')}</p>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={dismiss}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              dismiss()
              void connect(asking.id, asking.fingerprint)
            }}
          >
            {t('ssh.trustYes')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
