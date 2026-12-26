/** Asks once whether Nexum may ask the providers for the usage, before any sign-in is read. */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { ClientBadge } from '../../components/ClientBadge'
import { LIVE_CLIENTS } from './prefs'

/** The question; `onAnswer` with null when it was closed without one. */
export function LiveUsageDialog(p: { onAnswer: (on: boolean | null) => void }) {
  const { t } = useTranslation()
  return (
    <Dialog open onOpenChange={(open) => !open && p.onAnswer(null)}>
      <DialogContent className="max-w-md">
        <DialogTitle>{t('usage.ask.title')}</DialogTitle>
        <DialogDescription>{t('usage.ask.body')}</DialogDescription>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
          {LIVE_CLIENTS.map((c) => (
            <span key={c} className="flex items-center gap-1.5">
              <ClientBadge client={c} size={14} />
              {t(`clients.${c}`)}
            </span>
          ))}
        </div>
        <p className="text-[13px] text-muted-foreground">{t('usage.ask.later')}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => p.onAnswer(false)}>
            {t('usage.ask.no')}
          </Button>
          <Button type="button" size="sm" onClick={() => p.onAnswer(true)}>
            {t('usage.ask.yes')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
