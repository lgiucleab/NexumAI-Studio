/** The Phone rail page (spec 4.5): phone control, its pairing code and the paired phones. */
import { useTranslation } from 'react-i18next'
import { usePolicy } from '../../lib/policy'
import { useSettings } from '../../stores/settings'
import { PhonePanel } from '../phone/PhonePanel'
import { LockedRow } from '../settings/LockedRow'
import { KeepInTray } from '../tray/TraySwitches'
import { RailPage, RailPageHeader } from './RailPage'

/** The page; signing in goes to Settings → Sync. */
export function PhonePage() {
  const { t } = useTranslation()
  const off = usePolicy((p) => p.denied.includes('phone'))
  return (
    <RailPage
      label={t('rail.pages.phone')}
      header={<RailPageHeader title={t('rail.pages.phone')} />}
    >
      <div className="flex w-full max-w-[640px] flex-col gap-3 px-6 py-5">
        <h3 className="text-[15px] font-medium">{t('phone.heading')}</h3>
        <p className="-mt-2 text-[13px] text-muted-foreground">{t('phone.lead')}</p>
        {off ? (
          <LockedRow title={t('policy.phone')} />
        ) : (
          <PhonePanel onSignIn={() => useSettings.getState().show('sync')} />
        )}
        <div>
          <h4 className="pb-1 text-[13px] font-medium">{t('tray.phoneHeading')}</h4>
          <KeepInTray hint={t('tray.phoneHint')} />
        </div>
      </div>
    </RailPage>
  )
}
