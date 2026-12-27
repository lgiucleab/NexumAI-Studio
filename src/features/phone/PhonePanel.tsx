/**
 * The Phone page's body: the phones that wait for the user's word, next to the number they show;
 * the paired phones, each with its own "Remove"; and the code that pairs the next one. Every phone
 * has its own key, so removing one leaves the others alone. Adding one needs the Nexum account;
 * signed out, the page offers the sign-in instead.
 */
import { Button } from '@/components/ui/button'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Private } from '../../components/Private'
import * as api from '../../lib/api'
import type { ApiError, PhoneInfo, PhoneStatus } from '../../lib/api'
import { cn } from '../../lib/cn'
import { timeAgo } from '../../lib/format'
import { copyText } from '../../lib/toast'
import { SettingRow } from '../settings/rows'

/** Most phones at once (`phones::MAX`). */
const PHONES_MAX = 5

/** The page's body; `onSignIn` leads a signed-out user to sync's sign-in. */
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

  const waiting = status?.phones.filter((p) => p.number) ?? []
  const paired = status?.phones.filter((p) => !p.number) ?? []
  const code = status?.code
  return (
    <>
      {waiting.map((p) => (
        <div
          key={p.id}
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-attention px-3.5 py-3"
        >
          <div className="min-w-0 flex-1">
            <Private>{t('phone.wants', { name: p.name })}</Private>
            <p className="text-[12px] text-muted-foreground">{t('phone.wantsHint')}</p>
          </div>
          <output className="font-mono text-[20px] tabular-nums">
            <Private>{p.number}</Private>
          </output>
          <Button size="sm" disabled={busy} onClick={() => void run(() => api.phoneAllow(p.id))}>
            {t('phone.allow')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => api.phoneRemove(p.id))}
          >
            {t('phone.deny')}
          </Button>
        </div>
      ))}
      {status && (
        <div className="divide-y divide-border">
          <h4 className="pb-1 text-[13px] font-medium">{t('phone.phones')}</h4>
          {paired.map((p) => (
            <PhoneRow
              key={p.id}
              phone={p}
              busy={busy}
              onRemove={() => void run(() => api.phoneRemove(p.id))}
            />
          ))}
          {!paired.length && (
            <p className="py-3 text-[13px] text-muted-foreground">{t('phone.none')}</p>
          )}
          {code ? (
            <div className="flex flex-wrap items-center gap-4 py-3">
              <Private>
                <img
                  alt={t('phone.qr')}
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(code.qrSvg)}`}
                  className="size-[132px] flex-none rounded-lg bg-white"
                />
              </Private>
              <div className="min-w-0 flex-1">
                <p>{t('phone.scan')}</p>
                <p className="text-[12px] text-muted-foreground">{t('phone.scanHint')}</p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void copyText(code.link)}>
                    {t('phone.copyLink')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void run(() => api.phoneRemove(code.id))}
                  >
                    {t('common.close')}
                  </Button>
                </div>
              </div>
            </div>
          ) : status.signedIn ? (
            <div className="pt-3">
              <Button
                size="sm"
                disabled={busy || status.phones.length >= PHONES_MAX}
                onClick={() => void run(api.phoneAdd)}
              >
                {t('phone.add')}
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-3 pt-3">
              <p className="flex-1 text-muted-foreground">{t('phone.signInBody')}</p>
              <Button onClick={onSignIn}>{t('phone.signIn')}</Button>
            </div>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-[14px] text-red">
          {t(`errors.${error.code}`, { defaultValue: error.message })}
        </p>
      )}
    </>
  )
}

/** One paired phone: its name, whether it is there now, and the button that removes it. */
function PhoneRow(p: { phone: PhoneInfo; busy: boolean; onRemove: () => void }) {
  const { t } = useTranslation()
  const { name, shared, connected, seen, alerts } = p.phone
  const title = shared ? t('phone.shared') : name
  const there = connected
    ? t('phone.connected')
    : seen
      ? t('phone.seen', { when: timeAgo(seen, undefined, 'long') })
      : t('phone.notConnected')
  const notes = [there, shared && t('phone.sharedHint'), alerts && t('phone.alertsOn')]
  return (
    <SettingRow
      title={
        <span className="flex items-center gap-2">
          <span
            className={cn('size-[7px] flex-none rounded-full', connected ? 'bg-green' : 'bg-input')}
          />
          <Private>{title}</Private>
        </span>
      }
      description={notes.filter(Boolean).map((n) => (
        <span key={String(n)} className="mr-3">
          {n}
        </span>
      ))}
    >
      <Button
        size="sm"
        variant="outline"
        disabled={p.busy}
        aria-label={`${t('common.remove')} ${title}`}
        onClick={p.onRemove}
      >
        {t('common.remove')}
      </Button>
    </SettingRow>
  )
}
