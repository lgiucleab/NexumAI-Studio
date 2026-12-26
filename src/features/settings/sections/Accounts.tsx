/**
 * Settings → Accounts and agents: the accounts by agent, each with whether it is signed in and
 * the one next step; "Add an account"; what this device still needs; and the agents to install or
 * update. Live usage, switching accounts at a limit and copying settings between Claude accounts
 * are under More options.
 */
import { DeviceSetup } from '../../accounts/SetupDevice'
import { Button } from '@/components/ui/button'
import { PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../../components/ui/dropdown-menu'
import { ClientBadge } from '../../../components/ClientBadge'
import type { Account, AccountStatus } from '../../../lib/api'
import { CLIENT_ORDER } from '../../chat/switchTargets'
import { useApp } from '../../../stores/app'
import { useSetup } from '../../../stores/setup'
import { AccountDialog } from '../../accounts/AccountDialog'
import { AccountRing } from '../../accounts/AccountRing'
import { SharedConfigDialog } from '../../accounts/SharedConfigDialog'
import { SignInDialog } from '../../accounts/SignInDialog'
import { ProvidersDialog } from '../../accounts/ProvidersDialog'
import { percentLeft, SWITCHES } from '../../../stores/limits'
import { FoldRow, MoreOptions, OptionsMenu, ROWS, SettingRow } from '../rows'
import { CanBeUsed, SwitchAccounts } from './AccountSwitching'
import { AgentsSection } from './Agents'
import { EuroRate, UsageSection } from './Usage'

/** The CLIs that say whether they are signed in. */
const TELLS: Account['client'][] = ['claude', 'codex']

/** How an account's sign-in stands; null until it was asked. */
type SignInState = 'signedIn' | 'signedOut' | 'failed' | 'cantTell' | null

/** Reads it from what the CLI answered. */
function signInState(account: Account, status: AccountStatus | 'unknown' | undefined): SignInState {
  if (!TELLS.includes(account.client)) {
    return 'cantTell'
  }
  if (status === undefined) {
    return null
  }
  if (status === 'unknown') {
    return 'failed'
  }
  return status.signedIn ? 'signedIn' : 'signedOut'
}

/** The sign-in in words: green when signed in, amber when not. */
function SignInLine({ account, state }: { account: Account; state: SignInState }) {
  const { t } = useTranslation()
  switch (state) {
    case 'signedIn':
      return <span className="text-green">{t('accounts.signedIn')}</span>
    case 'signedOut':
      return <span className="text-caution">{t('accounts.signedOut')}</span>
    case 'failed':
      return <span>{t('accounts.checkFailed')}</span>
    case 'cantTell':
      return <span>{t('accounts.cantTell', { client: t(`clients.${account.client}`) })}</span>
    case null:
      return null
  }
}

/** The Accounts section. */
export function AccountsSection() {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const status = useApp((s) => s.status)
  const usage = useApp((s) => s.usage)
  const refreshAccount = useApp((s) => s.refreshAccount)
  const removeAccount = useApp((s) => s.removeAccount)
  // `editing: null` adds a new account.
  const [dialog, setDialog] = useState<{ editing: Account | null } | null>(null)
  const [signIn, setSignIn] = useState<Account | null>(null)
  /** Whether copying settings between accounts is open. */
  const [sharing, setSharing] = useState(false)
  const [providers, setProviders] = useState<Account | null>(null)
  /** Signs in, or opens "Set up this device" when the CLI is missing here. */
  const startSignIn = (a: Account) =>
    void useSetup
      .getState()
      .readyToSignIn(a.client)
      .then((ok) => ok && setSignIn(a))
  /** Whether chats can move between this CLI's accounts: there must be two. */
  const switches = (client: Account['client']) =>
    SWITCHES.includes(client) && accounts.filter((a) => a.client === client).length > 1
  /** What is used or left of the account's 5-hour limit; null before the first reading. */
  const limit = (a: Account) => {
    const pct = usage[a.id]?.usage.five_hour_pct
    const left = switches(a.client) ? percentLeft(usage[a.id], Date.now()) : null
    if (left !== null) {
      return t('limit.left', { n: Math.round(left) })
    }
    return pct == null ? null : t('accounts.fiveHour', { pct: Math.round(pct) })
  }
  const signedOut = (a: Account) => signInState(a, status[a.id]) === 'signedOut'
  return (
    <>
      <ul aria-label={t('settings.accounts.title')} className="flex flex-col gap-1">
        {CLIENT_ORDER.flatMap((client) => {
          const group = accounts.filter((a) => a.client === client)
          if (group.length === 0) {
            return []
          }
          return [
            // The provider's heading, as in the accounts list box; not an account row.
            <li
              key={client}
              role="presentation"
              className="flex items-center gap-2 pt-2 pb-0.5 text-[12px] font-medium text-muted-foreground first:pt-0"
            >
              <ClientBadge client={client} size={13} />
              {t(`clients.${client}`)}
            </li>,
            ...group.map((a) => (
              <li key={a.id} className="flex items-center gap-3 py-1">
                <AccountRing
                  account={a}
                  status={status[a.id]}
                  fiveHourPct={usage[a.id]?.usage.five_hour_pct ?? null}
                  // A picture here: the row's menu holds the actions.
                  aria-hidden
                  tabIndex={-1}
                  className="pointer-events-none flex-none"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-medium">{a.name}</div>
                  <div className="truncate text-[13px] text-muted-foreground">
                    <SignInLine account={a} state={signInState(a, status[a.id])} />
                    {limit(a) && (
                      <span className="before:mx-1 before:content-['·']">{limit(a)}</span>
                    )}
                  </div>
                </div>
                {signedOut(a) && (
                  <Button type="button" size="sm" onClick={() => startSignIn(a)}>
                    {t('accounts.signIn')}
                  </Button>
                )}
                {signInState(a, status[a.id]) === 'failed' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void refreshAccount(a.id)}
                  >
                    {t('mcp.checkAgain')}
                  </Button>
                )}
                <OptionsMenu label={t('accounts.menu', { name: a.name })}>
                  <DropdownMenuItem onSelect={() => startSignIn(a)}>
                    {t('accounts.signIn')}
                  </DropdownMenuItem>
                  {a.client === 'open_code' && (
                    <DropdownMenuItem onSelect={() => setProviders(a)}>
                      {t('accounts.providers.open')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => void refreshAccount(a.id)}>
                    {t('accounts.checkStatus')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog({ editing: a })}>
                    {t('accounts.edit')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-red" onSelect={() => void removeAccount(a.id)}>
                    {t('accounts.remove')}
                  </DropdownMenuItem>
                </OptionsMenu>
              </li>
            ))
          ]
        })}
      </ul>
      <Button
        type="button"
        size="sm"
        variant={accounts.length === 0 ? 'default' : 'outline'}
        data-setting="addAccount"
        className="mt-3"
        onClick={() => setDialog({ editing: null })}
      >
        <PlusIcon aria-hidden />
        {t('accounts.add')}
      </Button>
      {dialog && (
        <AccountDialog
          open
          editing={dialog.editing}
          onOpenChange={(o) => !o && setDialog(null)}
          // The default login may already be signed in; check it instead of asking again.
          onAdded={(a) => (a.configDir === null ? void refreshAccount(a.id) : startSignIn(a))}
        />
      )}
      {signIn && <SignInDialog account={signIn} onClose={() => setSignIn(null)} />}
      {providers && <ProvidersDialog account={providers} onClose={() => setProviders(null)} />}
      <DeviceSetup />
      <div className={ROWS}>
        <FoldRow
          id="agents"
          title={t('settings.agents.title')}
          description={t('settings.agents.hint')}
        >
          <AgentsSection />
        </FoldRow>
      </div>
      <MoreOptions>
        <UsageSection />
        <EuroRate />
        {CLIENT_ORDER.filter(switches).map((client) => (
          <div key={client}>
            <SwitchAccounts client={client} />
            {accounts
              .filter((a) => a.client === client)
              .map((a) => (
                <CanBeUsed key={a.id} account={a} />
              ))}
          </div>
        ))}
        <SettingRow id="sharedConfig" title={t('shared.title')} description={t('shared.short')}>
          <Button type="button" size="sm" variant="outline" onClick={() => setSharing(true)}>
            {t('shared.open')}
          </Button>
        </SettingRow>
      </MoreOptions>
      {sharing && <SharedConfigDialog onClose={() => setSharing(false)} />}
    </>
  )
}
