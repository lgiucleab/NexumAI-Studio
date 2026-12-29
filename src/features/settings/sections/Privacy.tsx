/**
 * Settings → Sync and privacy (spec step 2.19): the "Share anonymous usage data" switch,
 * off by default, the full list of what is sent, and the random install id
 * with a reset. The switch is off and explains itself when this build has no
 * PostHog key or the computer turns usage data off (DO_NOT_TRACK, CI).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePolicyText } from '../../../lib/policy'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  telemetryResetId,
  telemetrySet,
  telemetryStatus,
  type TelemetryStatus
} from '../../../lib/api'
import { setHidePersonal, usePrivacy } from '../../../lib/privacy'
import { FoldRow, MoreOptions, ROWS, SettingRow } from '../rows'
import { useSync } from '../../../stores/sync'
import { openRailPage } from '../../rail/pages'
import { DeleteAccount } from './DeleteAccount'

/** The items of "Exactly what is sent", in order. */
const SENT = [
  'common',
  'appOpened',
  'agentStarted',
  'messageSent',
  'agentError',
  'projectAdded',
  'paneSplit',
  'settingChanged',
  'optedIn'
] as const

/** The Privacy section. */
export function PrivacySection() {
  const { t } = useTranslation()
  const signedIn = useSync((s) => s.status?.signedIn)
  const hide = usePrivacy((s) => s.hide)
  const [status, setStatus] = useState<TelemetryStatus | null>(null)
  useEffect(() => {
    telemetryStatus()
      .then(setStatus)
      .catch(() => {})
  }, [])
  /** Runs a change and shows the state the backend reports back. */
  const change = (run: () => Promise<TelemetryStatus>) => {
    run()
      .then(setStatus)
      .catch(() => {})
  }
  const setBy = usePolicyText()
  const note = status?.blockedBy
    ? status.blockedBy === 'policy'
      ? setBy
      : t('settings.privacy.blocked', { name: status.blockedBy })
    : status && !status.available
      ? t('settings.privacy.noKey')
      : null
  return (
    <>
      <div className={ROWS}>
        <SettingRow
          id="phone"
          title={t('settings.phone.title')}
          description={t('settings.phone.hint')}
        >
          <Button size="sm" variant="outline" onClick={() => openRailPage('phone')}>
            {t('settings.phone.open')}
          </Button>
        </SettingRow>
        <SettingRow
          id="hidePersonal"
          title={t('settings.privacy.hide')}
          description={t('settings.privacy.hideBody')}
        >
          <Switch
            aria-label={t('settings.privacy.hide')}
            checked={hide}
            onCheckedChange={setHidePersonal}
          />
        </SettingRow>
        <SettingRow
          id="share"
          title={t('settings.privacy.share')}
          description={
            <>
              {t('settings.privacy.shareBody')}
              {note && <span className="mt-1 block text-warning">{note}</span>}
            </>
          }
        >
          <Switch
            aria-label={t('settings.privacy.share')}
            checked={!!status?.available && status.enabled}
            disabled={!status?.available}
            onCheckedChange={(on) => change(() => telemetrySet(on))}
          />
        </SettingRow>
        <FoldRow title={t('settings.privacy.sent.title')}>
          <ul className="list-disc pl-5 text-muted-foreground">
            {SENT.map((k) => (
              <li key={k}>{t(`settings.privacy.sent.${k}`)}</li>
            ))}
          </ul>
        </FoldRow>
      </div>
      <MoreOptions>
        <SettingRow
          id="installId"
          title={t('settings.privacy.id')}
          description={<span className="font-mono text-[13px]">{status?.installId}</span>}
        >
          <Button size="sm" variant="outline" onClick={() => change(telemetryResetId)}>
            {t('settings.privacy.reset')}
          </Button>
        </SettingRow>
        {signedIn && <DeleteAccount />}
      </MoreOptions>
    </>
  )
}
