/**
 * The Sync dialog, opened from the rail's settings menu. Its body follows
 * the state: not available, stopped (wiped elsewhere or removed), signed
 * out, the one-time recovery key, the merge list, first setup or join, and
 * finally the synced view with devices and "Delete synced data".
 */
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { TriangleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Private } from '../../components/Private'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { usePolicy } from '../../lib/policy'
import { useSetup } from '../../stores/setup'
import { useSync } from '../../stores/sync'
import { LockedRow } from '../settings/LockedRow'
import { MoreOptions, SettingRow } from '../settings/rows'
import { SignInOptions } from '../signin/SignInScreen'
import { Devices } from './Devices'
import { JoinOrRecover } from './JoinOrRecover'
import { MergeScreen } from './MergeScreen'
import { SetupRecovery } from './SetupRecovery'
import { card, footer, heading } from './ui'

/** The dialog around `SyncSettings`. */
export function SyncDialog() {
  const { t } = useTranslation()
  const open = useSync((s) => s.dialogOpen)
  const setOpen = useSync((s) => s.setDialogOpen)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="w-[600px]" aria-describedby={undefined}>
        <DialogTitle className="sr-only">{t('sync.title')}</DialogTitle>
        <SyncSettings onClose={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

/** The dialog body for the current state; without `onClose` (on the Settings page) there is no Done. */
export function SyncSettings({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation()
  const s = useSync()
  const status = s.status
  const off = usePolicy((p) => p.denied.includes('sync'))
  if (!status) {
    return null
  }
  if (off) {
    return <Off signedIn={status.signedIn} />
  }
  if (!status.configured) {
    return <p className="text-muted-foreground">{t('sync.notConfigured')}</p>
  }
  if (s.stopped) {
    return <Stopped />
  }
  if (!status.signedIn) {
    return <SignedOut />
  }
  if (s.recoveryKey) {
    return <SetupRecovery />
  }
  if (s.mergePairs?.length) {
    return <MergeScreen pairs={s.mergePairs} busy={s.busy} onMerge={(p) => void s.merge(p)} />
  }
  if (!status.deviceReady) {
    return status.accountHasData ? (
      <JoinOrRecover onNotNow={onClose} />
    ) : (
      <SetupFirst onNotNow={onClose} />
    )
  }
  return <Synced onClose={onClose} />
}

/** Sync is off by policy. The account stays: the phone uses it, and it can be signed out of. */
function Off({ signedIn }: { signedIn: boolean }) {
  const { t } = useTranslation()
  const signOut = useSync((s) => s.signOut)
  const phone = usePolicy((p) => !p.denied.includes('phone'))
  return (
    <div className="flex flex-col gap-3">
      <LockedRow title={t('sync.title')} />
      {signedIn ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() => void signOut()}
        >
          {t('sync.signOut')}
        </Button>
      ) : (
        phone && (
          <div className="flex w-[340px] max-w-full flex-col gap-3">
            <p className="text-muted-foreground">{t('policy.phoneAccount')}</p>
            <SignInOptions />
          </div>
        )
      )}
    </div>
  )
}

/** Signed out: what sync is, and the ways to sign in. */
function SignedOut() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-3.5">
      <h3 className={heading}>{t('sync.heroTitle')}</h3>
      <p className="text-muted-foreground">{t('sync.heroBody')}</p>
      <div className="w-[340px] max-w-full">
        <SignInOptions />
      </div>
    </div>
  )
}

/** First device of the account: make the keys and the recovery key. `onNotNow` (dialog only) skips setup. */
function SetupFirst({ onNotNow }: { onNotNow?: () => void }) {
  const { t } = useTranslation()
  const setup = useSync((s) => s.setup)
  const signOut = useSync((s) => s.signOut)
  const busy = useSync((s) => s.busy)
  return (
    <div className="flex flex-col gap-3">
      <h3 className={heading}>{t('sync.setupTitle')}</h3>
      <p className="text-muted-foreground">{t('sync.setupBody')}</p>
      <div className={footer}>
        {onNotNow && (
          <Button type="button" variant="ghost" onClick={onNotNow}>
            {t('sync.notNow')}
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={() => void signOut()}>
          {t('sync.signOut')}
        </Button>
        <Button type="button" variant="default" disabled={busy} onClick={() => void setup()}>
          {t('sync.setupButton')}
        </Button>
      </div>
    </div>
  )
}

/** Synced: when it last did, the devices, and under a fold the key, signing out and deleting. */
function Synced({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation()
  const s = useSync()
  const [wiping, setWiping] = useState(false)
  const [typed, setTyped] = useState('')
  const word = t('sync.wipeWord')

  if (wiping) {
    return (
      <div className="flex flex-col gap-3">
        <h3 className={heading}>{t('sync.wipeTitle')}</h3>
        <p className="text-muted-foreground">{t('sync.wipeBody')}</p>
        <label className="flex flex-col gap-1.5">
          <span>{t('sync.wipeType', { word })}</span>
          <Input
            className="w-40 font-mono"
            value={typed}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        <div className={footer}>
          <Button type="button" variant="ghost" onClick={() => setWiping(false)}>
            {t('sync.cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={s.busy || typed.trim() !== word}
            onClick={() => void s.wipe().then(() => setWiping(false))}
          >
            {t('sync.wipeButton')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <SettingRow
        title={<span className="font-medium text-green">{t('sync.onTitle')}</span>}
        description={
          <>
            {s.lastSync
              ? t('sync.lastSynced', { time: new Date(s.lastSync).toLocaleTimeString() })
              : t('sync.notSyncedYet')}
            {s.status?.email && (
              <span className="before:mx-1 before:content-['·']">
                <Private>{s.status.email}</Private>
              </span>
            )}
            <span className="block">{t('sync.encrypted')}</span>
          </>
        }
      >
        <Button type="button" size="sm" variant="outline" onClick={() => void s.syncNow()}>
          {t('sync.now')}
        </Button>
      </SettingRow>
      {s.progress && (
        <div className={card}>
          <p className="mb-1.5 text-[13px] text-faint">
            {t('sync.uploading', {
              pushed: s.progress.pushed.toLocaleString(),
              total: s.progress.total.toLocaleString()
            })}
          </p>
          <div className="h-1.5 overflow-hidden rounded-full bg-border">
            <div
              className="h-full bg-primary"
              style={{ width: `${(100 * s.progress.pushed) / Math.max(1, s.progress.total)}%` }}
            />
          </div>
        </div>
      )}
      {s.clockSkew && <p className="text-[13px] text-caution">{t('sync.clockSkew')}</p>}
      <Devices />
      <MoreOptions title={t('sync.more')}>
        <SettingRow title={t('sync.keyTitle')} description={t('sync.keyHint')} />
        <SettingRow title={t('setup.openFromSettings')} description={t('setup.intro')}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              onClose?.()
              useSetup.getState().show()
            }}
          >
            {t('setup.setUp')}
          </Button>
        </SettingRow>
        <SettingRow title={t('sync.signOutHere')} description={t('sync.signOutHint')}>
          <Button type="button" size="sm" variant="outline" onClick={() => void s.signOut()}>
            {t('sync.signOut')}
          </Button>
        </SettingRow>
        <SettingRow title={t('sync.wipeButton')} description={t('sync.deleteHint')}>
          <Button
            type="button"
            size="sm"
            variant="destructive-chip"
            onClick={() => setWiping(true)}
          >
            {t('sync.deleteShort')}
          </Button>
        </SettingRow>
      </MoreOptions>
      {onClose && (
        <div className={footer}>
          <Button type="button" size="sm" variant="outline" onClick={onClose}>
            {t('sync.done')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** Sync stopped: wiped elsewhere (sign out or start again) or removed (sign out). */
function Stopped() {
  const { t } = useTranslation()
  const s = useSync()
  const wiped = s.stopped === 'wiped'
  return (
    <div className="flex flex-col gap-3">
      <h3 className={heading}>{t('sync.stoppedTitle')}</h3>
      <Alert variant="warning" className="text-[13px]">
        <TriangleAlertIcon aria-hidden />
        <AlertDescription className="text-[13px]">
          {t(wiped ? 'sync.wiped' : 'sync.removed')}
        </AlertDescription>
      </Alert>
      {wiped && <p className="text-[13px] text-faint">{t('sync.startAgainNote')}</p>}
      <div className={footer}>
        <Button type="button" variant="ghost" onClick={() => void s.signOut()}>
          {t('sync.signOut')}
        </Button>
        {wiped && (
          <Button
            type="button"
            variant="default"
            disabled={s.busy}
            onClick={() => void s.startAgain()}
          >
            {t('sync.startAgain')}
          </Button>
        )}
      </div>
    </div>
  )
}
