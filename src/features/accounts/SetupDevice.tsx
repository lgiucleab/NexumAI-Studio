/**
 * "This device" (Settings → Accounts and agents): after a join or recovery the accounts are synced,
 * but each CLI must be installed here and signed in by hand (rule 2: the
 * CLI does the sign-in, Nexum never moves credentials). One row per
 * account: Install (official command, consent, visible terminal), Show
 * steps (when no method works without admin), or Sign in.
 */
import { toast } from 'sonner'
import i18n from '../../i18n'
import { Button } from '@/components/ui/button'
import type { Channel } from '@tauri-apps/api/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Terminal } from '../../components/LazyTerminal'
import { accountsStatus, clientsInstall, type PtyMessage } from '../../lib/api'
import { needsSetup, useSetup, type SetupRow } from '../../stores/setup'
import { ConsentDialog } from '../market/ConsentDialog'

import { InstallSteps } from './InstallSteps'
import { SignInDialog } from './SignInDialog'

/** The label under the account's name. */
function stateLabel(row: SetupRow): string {
  switch (row.state) {
    case 'signedIn':
      return 'setup.signedIn'
    case 'signIn':
      return 'setup.installed'
    case 'installing':
      return 'setup.installing'
    default:
      return row.check.node === 'missing' || row.check.node === 'old'
        ? 'setup.needsNode'
        : 'setup.notInstalled'
  }
}

/** One account's row; `open` is what is expanded under it. */
export function DeviceRow({ row }: { row: SetupRow }) {
  const { t } = useTranslation()
  const { recheck, setInstalling, markSignedIn } = useSetup.getState()
  const [open, setOpen] = useState<'consent' | 'terminal' | 'steps' | null>(null)
  const [failed, setFailed] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const { account, check } = row

  const onExit = useCallback(
    (code: number | null) => {
      // Re-check either way: a failed install may still have left a working CLI.
      setFailed(code !== 0)
      if (code === 0) {
        setOpen(null)
        toast.success(i18n.t('toast.installed', { name: i18n.t(`clients.${account.client}`) }))
      }
      void recheck(account.client)
    },
    [account.client, recheck]
  )
  const run = useCallback(
    (cols: number, rows: number, ch: Channel<PtyMessage>) =>
      // A PTY that never starts never exits: count it as a failed run, so the
      // row leaves "installing". The rejection still reaches the terminal.
      clientsInstall(account.client, cols, rows, ch).catch((e: unknown) => {
        onExit(null)
        throw e
      }),
    [account.client, onExit]
  )

  let action: React.ReactNode = null
  if (row.state === 'install') {
    action = (
      <Button
        type="button"
        variant="default"
        onClick={() => {
          setFailed(false)
          setOpen('consent')
        }}
      >
        {t('setup.install')}
      </Button>
    )
  } else if (row.state === 'steps') {
    action = (
      <Button
        type="button"
        variant="ghost"
        onClick={() => setOpen(open === 'steps' ? null : 'steps')}
      >
        {t(open === 'steps' ? 'setup.hideSteps' : 'setup.showSteps')}
      </Button>
    )
  } else if (row.state === 'signIn') {
    action = (
      <Button type="button" variant="outline" onClick={() => setSigningIn(true)}>
        {t('setup.signIn')}
      </Button>
    )
  } else if (row.state === 'signedIn') {
    action = <span className="text-[13px] text-green">{t('setup.done')}</span>
  }

  return (
    <li className="flex flex-col gap-2 border-b border-border py-2.5 last:border-0">
      <div className="flex items-center gap-2.5">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: account.color }} />
        <div className="min-w-0 flex-1">
          <b className="text-[14px]">{account.name}</b>
          <p className="text-[13px] text-faint">
            {t('setup.row', { client: t(`clients.${account.client}`), state: t(stateLabel(row)) })}
          </p>
        </div>
        {action}
      </div>
      {failed && <p className="text-[13px] text-caution">{t('setup.installFailed')}</p>}
      {open === 'consent' && check.method && (
        <ConsentDialog
          consent={{ kind: 'install', command: check.method.command }}
          clientName={t(`clients.${account.client}`)}
          onConfirm={() => {
            setInstalling(account.client)
            setOpen('terminal')
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {open === 'terminal' && (
        <div className="h-[220px] overflow-hidden rounded-lg border border-input bg-background">
          <Terminal open={run} onExit={onExit} />
        </div>
      )}
      {open === 'steps' && row.state === 'steps' && (
        <InstallSteps check={check} onCheckAgain={() => void recheck(account.client)} />
      )}
      {signingIn && (
        <SignInDialog
          account={account}
          onClose={() => {
            setSigningIn(false)
            // Unknown status (Gemini, OpenCode): finishing the sign-in counts as done.
            if (row.status === null) {
              markSignedIn(account.id)
            } else {
              void accountsStatus(account.id).then((s) => s?.signedIn && markSignedIn(account.id))
            }
          }}
        />
      )}
    </li>
  )
}

/** Settings → Accounts and agents → "This device": one row per account (spec 3.8: a section, never a modal). */
export function DeviceSetup() {
  const { t } = useTranslation()
  const rows = useSetup((s) => s.rows)
  const focus = useSetup((s) => s.focus)
  // With nothing to do, the accounts above already say who is signed in. An install keeps it:
  // its terminal is here.
  const needed = needsSetup(rows) || rows.some((r) => r.state === 'installing')
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    void useSetup.getState().load()
  }, [])
  useEffect(() => {
    // "Set up" (notice, checklist, a sign-in with no CLI) lands here: bring it into view once.
    if (focus && needed) {
      ref.current?.scrollIntoView({ block: 'start' })
      useSetup.setState({ focus: false })
    }
  }, [focus, needed])
  if (!needed) {
    return null
  }
  return (
    <section ref={ref} aria-labelledby="device-setup" className="flex flex-col gap-1">
      <h3 id="device-setup" className="text-[14px] font-medium">
        {t('setup.section')}
      </h3>
      <p className="text-[14px] text-muted-foreground">{t('setup.intro')}</p>
      <ul>
        {rows.map((r) => (
          <DeviceRow key={r.account.id} row={r} />
        ))}
      </ul>
    </section>
  )
}
