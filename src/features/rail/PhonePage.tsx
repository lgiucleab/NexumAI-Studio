/** The Phone rail page (spec 4.5): phone control, its pairing code and the paired phones. */
import { useTranslation } from 'react-i18next'
import { useSettings } from '../../stores/settings'
import { PhonePanel } from '../phone/PhoneDialog'
import { RailPage, RailPageHeader } from './RailPage'

/** The page; signing in goes to Settings → Sync. */
export function PhonePage() {
  const { t } = useTranslation()
  return (
    <RailPage
      label={t('rail.pages.phone')}
      header={<RailPageHeader title={t('rail.pages.phone')} />}
    >
      <div className="flex max-w-[720px] flex-col gap-3 px-6 py-4">
        <p className="text-[13px] text-muted-foreground">{t('phone.body')}</p>
        <PhonePanel onSignIn={() => useSettings.getState().show('sync')} />
      </div>
    </RailPage>
  )
}
