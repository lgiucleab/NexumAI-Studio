/**
 * Settings → Privacy (spec step 2.19): the "Share anonymous usage data" switch,
 * off by default, the full list of what is sent, and the random install id
 * with a reset. The switch is off and explains itself when this build has no
 * PostHog key or the computer turns usage data off (DO_NOT_TRACK, CI).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import {
  telemetryResetId,
  telemetrySet,
  telemetryStatus,
  type TelemetryStatus
} from '../../../lib/api'
import { ROWS, SettingRow } from '../rows'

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
  const note = status?.blockedBy
    ? status.blockedBy === 'policy'
      ? t('policy.set')
      : t('settings.privacy.blocked', { name: status.blockedBy })
    : status && !status.available
      ? t('settings.privacy.noKey')
      : null
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">{t('settings.privacy.body')}</p>
      <div className={ROWS}>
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
        <div className="py-3.5">
          <div className="rounded-lg border border-border text-[13px]">
            <div className="border-b border-border px-3 py-2 font-medium text-muted-foreground">
              {t('settings.privacy.sent.title')}
            </div>
            <ul className="list-disc py-2 pr-3 pl-7 text-muted-foreground">
              {SENT.map((k) => (
                <li key={k}>{t(`settings.privacy.sent.${k}`)}</li>
              ))}
            </ul>
          </div>
        </div>
        <SettingRow
          id="installId"
          title={t('settings.privacy.id')}
          description={<span className="font-mono text-[12.5px]">{status?.installId}</span>}
        >
          <Button size="sm" variant="outline" onClick={() => change(telemetryResetId)}>
            {t('settings.privacy.reset')}
          </Button>
        </SettingRow>
      </div>
    </div>
  )
}
