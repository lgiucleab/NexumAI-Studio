/**
 * The agents on an SSH host and whether each is signed in there (Phase 4 §6.8.4). Signing in is
 * the official CLI's own, in a terminal on the host: no sign-in of this computer is copied.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { CheckIcon } from 'lucide-react'
import { ClientBadge } from '../../components/ClientBadge'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import type { Account, HostRow } from '../../lib/api'
import { hostOf } from '../../lib/place'
import { useApp } from '../../stores/app'
import { useHosts } from '../../stores/hosts'
import { SignInDialog } from '../accounts/SignInDialog'

/** Props: the host, and picking one of its accounts, where that makes sense. */
type Props = {
  host: HostRow['host']
  onSignIn: (account: Account) => void
  picked?: string | null
  onPick?: (account: Account) => void
}

/** The list, asked of the host each time it is shown. */
export function HostAccounts({ host, onSignIn, picked, onPick }: Props) {
  const { t } = useTranslation()
  const accounts = useApp(
    useShallow((s) => s.hostAccounts.filter((a) => hostOf(a.configDir) === host.id))
  )
  const status = useApp((s) => s.status)
  const [asking, setAsking] = useState(true)
  useEffect(() => {
    let gone = false
    void useHosts
      .getState()
      .loadAccounts(host.id)
      .then(() => gone || setAsking(false))
    return () => void (gone = true)
  }, [host.id])
  return (
    <>
      <ul aria-label={t('ssh.accountsOn', { name: host.name })} className="flex flex-col">
        {accounts.map((a) => {
          const known = status[a.id]
          const out = typeof known === 'object' && !known.signedIn
          const name = t(`clients.${a.client}`)
          return (
            <li key={a.id} className="flex min-h-8 items-center gap-2 text-[13px]">
              {onPick ? (
                <button
                  type="button"
                  disabled={out}
                  aria-label={name}
                  aria-pressed={picked === a.id}
                  onClick={() => onPick(a)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left enabled:hover:bg-accent disabled:text-faint"
                >
                  <ClientBadge client={a.client} size={14} />
                  <span className="truncate">{name}</span>
                  {picked === a.id && <CheckIcon aria-hidden className="size-3.5 flex-none" />}
                </button>
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <ClientBadge client={a.client} size={14} />
                  <span className="truncate">{name}</span>
                </span>
              )}
              {out ? (
                <Button size="xs" variant="outline" onClick={() => onSignIn(a)}>
                  {t('accounts.signIn')}
                </Button>
              ) : (
                <span className="flex-none text-[12.5px] text-muted-foreground">
                  {t(typeof known === 'object' ? 'ssh.signedInThere' : 'accounts.statusUnknown')}
                </span>
              )}
            </li>
          )
        })}
      </ul>
      {accounts.length === 0 && (
        <p role="status" className="py-1 text-[13px] text-faint">
          {t(asking ? 'ssh.looking' : 'ssh.noAgents', { name: host.name })}
        </p>
      )}
      <p className="pt-1 text-[12.5px] text-faint">{t('ssh.signInHint', { name: host.name })}</p>
    </>
  )
}

/** The list on its own, from the host's menu in Settings. */
export function HostAccountsDialog({
  host,
  onClose
}: {
  host: HostRow['host']
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [signIn, setSignIn] = useState<Account | null>(null)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[440px]" aria-describedby={undefined}>
        <DialogTitle>{t('ssh.accountsOn', { name: host.name })}</DialogTitle>
        <div>
          <HostAccounts host={host} onSignIn={setSignIn} />
        </div>
        {signIn && <SignInDialog account={signIn} onClose={() => setSignIn(null)} />}
      </DialogContent>
    </Dialog>
  )
}
