/**
 * Sign-in for an account: the CLI's own login with the account's own settings folder (rule 2:
 * Nexum never touches the credentials, the CLI does it all). Claude Code opens the browser and
 * this window only waits; the others, and accounts on a host, run in the built-in terminal.
 */
import type { Channel } from '@tauri-apps/api/core'
import { CircleAlertIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Terminal } from '../../components/LazyTerminal'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner'
import {
  accountsLogin,
  accountsSignIn,
  accountsSignInStop,
  type Account,
  type PtyMessage
} from '../../lib/api'
import { hostOf } from '../../lib/place'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'

/** Whether the account is signed in here, as last checked. */
const signedIn = (id: string) => {
  const s = useApp.getState().status[id]
  return typeof s === 'object' && s !== null && s.signedIn
}

/** Waits while the user signs in to Claude in the browser; leaving it stops the sign-in. */
function BrowserSignIn({
  account,
  onDone,
  onCancel,
  onTerminal
}: {
  account: Account
  onDone: () => void
  onCancel: () => void
  onTerminal: () => void
}) {
  const { t } = useTranslation()
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  // Runs once per attempt: a new `onDone` must not open the browser again.
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    let left = false
    let started = false
    // A tick later, so strict mode's extra mount does not open a second browser page.
    const timer = setTimeout(() => {
      started = true
      accountsSignIn(account.id)
        .catch(() => false)
        .then((worked) => {
          started = false
          if (left) {
            return
          }
          if (worked) {
            done.current()
          } else {
            setFailed(true)
          }
        })
    })
    return () => {
      left = true
      clearTimeout(timer)
      if (started) {
        void accountsSignInStop(account.id)
      }
    }
  }, [account.id, attempt])
  return (
    <DialogContent size="form" showCloseButton>
      <DialogTitle>{t('accounts.signInTitle', { name: account.name })}</DialogTitle>
      <DialogDescription>{t('accounts.signInBrowser', { name: account.name })}</DialogDescription>
      <div
        role="status"
        className="flex items-center gap-3 rounded-lg border border-border bg-background px-3.5 py-3"
      >
        {failed ? (
          <CircleAlertIcon aria-hidden className="size-4 flex-none text-destructive" />
        ) : (
          <LoadingSpinner className="size-4" />
        )}
        <div className="min-w-0">
          <div>{t(failed ? 'accounts.signInFailed' : 'accounts.signInWaiting')}</div>
          <div className="text-xs text-muted-foreground">
            {t(failed ? 'accounts.signInFailedHint' : 'accounts.signInWaitingHint')}
          </div>
        </div>
      </div>
      <DialogFooter
        start={
          <Button variant="ghost" onClick={onTerminal}>
            {t('accounts.signInTerminal')}
          </Button>
        }
      >
        <Button variant="outline" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        {failed && (
          <Button
            onClick={() => {
              setFailed(false)
              setAttempt((n) => n + 1)
            }}
          >
            {t('accounts.signInRetry')}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  )
}

/** The sign-in dialog for `account`; closing it re-checks the account's status. */
export function SignInDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const { t } = useTranslation()
  const [terminal, setTerminal] = useState(
    account.client !== 'claude' || hostOf(account.configDir) !== null
  )
  const command = useSetup((s) => s.agents[account.client]?.loginSlash)
  const open = useCallback(
    (cols: number, rows: number, ch: Channel<PtyMessage>) =>
      accountsLogin(account.id, cols, rows, ch),
    [account.id]
  )
  /** Closes and re-checks the account; `worked` when the CLI said the sign-in did. */
  const close = (worked: boolean) => {
    const was = signedIn(account.id)
    void useApp
      .getState()
      .refreshAccount(account.id)
      .then(() => {
        // Orca's "Signed in to Codex": only when this sign-in changed it.
        if ((worked || !was) && signedIn(account.id)) {
          toast.success(t('toast.signedIn', { client: t(`clients.${account.client}`) }))
        }
      })
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && close(false)}>
      {terminal ? (
        <DialogContent className="w-[720px]">
          <DialogTitle>{t('accounts.signInTitle', { name: account.name })}</DialogTitle>
          <DialogDescription>
            {[command && t('settings.agents.loginSlash', { command }), t('accounts.signInHint')]
              .filter(Boolean)
              .join(' ')}
          </DialogDescription>
          <div className="h-[380px] overflow-hidden rounded-lg border border-input bg-background">
            <Terminal open={open} />
          </div>
        </DialogContent>
      ) : (
        <BrowserSignIn
          account={account}
          onDone={() => close(true)}
          onCancel={() => close(false)}
          onTerminal={() => setTerminal(true)}
        />
      )}
    </Dialog>
  )
}
