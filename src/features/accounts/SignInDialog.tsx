/**
 * Sign-in for an account: the CLI's own login running in the
 * built-in terminal with the account's own settings folder (rule 2: Nexum
 * never touches the credentials, the CLI does it all).
 */
import type { Channel } from '@tauri-apps/api/core'
import { useCallback } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Terminal } from '../../components/LazyTerminal'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { accountsLogin, type Account, type PtyMessage } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'

/** Whether the account is signed in here, as last checked. */
const signedIn = (id: string) => {
  const s = useApp.getState().status[id]
  return typeof s === 'object' && s !== null && s.signedIn
}

/** The sign-in dialog for `account`; closing it re-checks the account's status. */
export function SignInDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const { t } = useTranslation()
  const command = useSetup((s) => s.agents[account.client]?.loginSlash)
  const open = useCallback(
    (cols: number, rows: number, ch: Channel<PtyMessage>) =>
      accountsLogin(account.id, cols, rows, ch),
    [account.id]
  )
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (o) {
          return
        }
        const was = signedIn(account.id)
        void useApp
          .getState()
          .refreshAccount(account.id)
          .then(() => {
            // Orca's "Signed in to Codex": only when this sign-in changed it.
            if (!was && signedIn(account.id)) {
              toast.success(t('toast.signedIn', { client: t(`clients.${account.client}`) }))
            }
          })
        onClose()
      }}
    >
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
    </Dialog>
  )
}
