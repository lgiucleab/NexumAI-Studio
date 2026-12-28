/**
 * The Phone page's body: three steps that pair a phone (turn it on, scan the QR code, check that
 * both screens show the same number), then the phones that connected. "Forget phones" makes a new
 * pairing key, which cuts every paired phone off. Turning it on needs the Nexum account; signed
 * out, the page offers the sign-in instead.
 */
import { Button } from '@/components/ui/button'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Private } from '../../components/Private'
import * as api from '../../lib/api'
import type { ApiError, PhoneStatus } from '../../lib/api'
import { cn } from '../../lib/cn'
import { SettingRow } from '../settings/rows'

/** The steps and the phone list; `onSignIn` leads a signed-out user to sync's sign-in. */
export function PhonePanel({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<PhoneStatus | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    const refresh = () =>
      void api
        .phoneStatus()
        .then((s) => live && setStatus(s))
        .catch((e) => live && setError(e as ApiError))
    refresh()
    // Phones connecting or dropping off update the list.
    const unlisten = listen('phone://changed', refresh)
    // Nothing announces a phone going quiet, so look again now and then.
    const timer = setInterval(refresh, 15_000)
    return () => {
      live = false
      clearInterval(timer)
      void unlisten.then((u) => u())
    }
  }, [])

  /** Runs a status-changing call and shows its result. */
  const run = async (f: () => Promise<PhoneStatus>) => {
    setBusy(true)
    setError(null)
    try {
      setStatus(await f())
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {status && !status.signedIn && !status.enabled ? (
        <div className="flex items-center gap-3 border-t border-border pt-3">
          <p className="flex-1 text-muted-foreground">{t('phone.signInBody')}</p>
          <Button type="button" variant="default" onClick={onSignIn}>
            {t('phone.signIn')}
          </Button>
        </div>
      ) : status ? (
        <>
          <div className="divide-y divide-border">
            <SettingRow title={t('phone.step1')} description={t('phone.step1Hint')}>
              <Button
                type="button"
                variant={status.enabled ? 'outline' : 'default'}
                disabled={busy}
                onClick={() => void run(status.enabled ? api.phoneDisable : api.phoneEnable)}
              >
                {t(status.enabled ? 'phone.turnOff' : 'phone.turnOn')}
              </Button>
            </SettingRow>
            <SettingRow
              title={<Step on={status.enabled}>{t('phone.step2')}</Step>}
              description={status.enabled && t('phone.how')}
            >
              {status.qrSvg && (
                <Private>
                  <img
                    alt={t('phone.qr')}
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(status.qrSvg)}`}
                    className="size-[132px] flex-none rounded-lg bg-white"
                  />
                </Private>
              )}
            </SettingRow>
            <SettingRow title={<Step on={status.enabled}>{t('phone.step3')}</Step>}>
              {status.number && (
                <output className="font-mono text-[20px] tabular-nums">
                  <Private>{status.number}</Private>
                </output>
              )}
            </SettingRow>
          </div>
          {status.enabled && (
            <div className="border-t border-border pt-3">
              <h4 className="text-[13px] font-medium text-muted-foreground">{t('phone.phones')}</h4>
              {status.phones.length === 0 ? (
                <p className="py-1.5 text-[14px] text-faint">{t('phone.none')}</p>
              ) : (
                status.phones.map((p, i) => (
                  <div key={i} className="flex items-center gap-2 py-1.5">
                    <span
                      className={cn(
                        'h-[7px] w-[7px] rounded-full',
                        p.connected ? 'bg-green' : 'bg-input'
                      )}
                    />
                    <span className="flex-1">
                      <Private>{p.name}</Private>
                    </span>
                    <span className="text-[13px] text-faint">
                      {t(p.connected ? 'phone.connected' : 'phone.notConnected')}
                    </span>
                  </div>
                ))
              )}
              <div className="mt-2 flex items-center gap-3">
                <p className="flex-1 text-[13px] text-faint">{t('phone.forgetHint')}</p>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.phoneDisable()
                      return api.phoneEnable()
                    })
                  }
                >
                  {t('phone.forget')}
                </Button>
              </div>
            </div>
          )}
        </>
      ) : null}
      {error && (
        <p role="alert" className="text-[14px] text-red">
          {t(`errors.${error.code}`, { defaultValue: error.message })}
        </p>
      )}
    </>
  )
}

/** A later step's name, faint until the first one is done. */
function Step({ on, children }: { on: boolean; children: string }) {
  return <span className={cn(!on && 'text-faint')}>{children}</span>
}
