/**
 * Settings → Accounts and agents: every agent CLI NexumAI Studio can talk to, whether it is
 * installed and signed in here, and the one button for its next step: Install,
 * Update or Sign in. Each runs the CLI's own command in the built-in terminal.
 */
import type { Channel } from '@tauri-apps/api/core'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ClientBadge } from '../../../components/ClientBadge'
import { Terminal } from '../../../components/LazyTerminal'
import { Tip } from '../../../components/ui/tooltip'
import {
  clientsCheck,
  clientsInstall,
  openLink,
  type Account,
  type AgentInfo,
  type ClientCheck,
  type ClientKind,
  type PtyMessage
} from '../../../lib/api'
import { usePolicy } from '../../../lib/policy'
import { useApp } from '../../../stores/app'
import { useSetup } from '../../../stores/setup'
import { AccountDialog } from '../../accounts/AccountDialog'
import { InstallSteps } from '../../accounts/InstallSteps'
import { SignInDialog } from '../../accounts/SignInDialog'
import { CLIENT_ORDER } from '../../chat/switchTargets'
import { ConsentDialog } from '../../market/ConsentDialog'

/** The agents someone has used here with a real account; the rest carry "Beta". */
const TRIED: ClientKind[] = ['claude', 'open_code']

/** The Agents section. */
export function AgentsSection() {
  const { t } = useTranslation()
  const agents = useSetup((s) => s.agents)
  const [query, setQuery] = useState('')
  useEffect(() => {
    void useSetup.getState().loadAgents()
  }, [])
  const found = CLIENT_ORDER.flatMap((c) => agents[c] ?? []).filter((a) =>
    t(`clients.${a.client}`).toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <>
      <p className="text-[13.5px] text-muted-foreground">{t('settings.agents.intro')}</p>
      <Input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label={t('settings.agents.search')}
        placeholder={t('settings.agents.search')}
      />
      <ul aria-label={t('settings.agents.title')} className="flex flex-col">
        {found.map((a) => (
          <Row key={a.client} agent={a} />
        ))}
      </ul>
      {found.length === 0 && query && (
        <p className="text-[13px] text-faint">{t('settings.agents.none')}</p>
      )}
    </>
  )
}

/** One agent: its name and state, its next step, and what that step opened under it. */
function Row({ agent }: { agent: AgentInfo }) {
  const { t } = useTranslation()
  const { client, installed, needs, docs } = agent
  const name = t(`clients.${client}`)
  const allowed = usePolicy((p) => p.allowed?.includes(client) ?? true)
  const accounts = useApp((s) => s.accounts)
  const status = useApp((s) => s.status)
  const mine = accounts.filter((a) => a.client === client)
  /** Only a CLI that can tell says "signed out"; the others count as ready. */
  const signedOut = (a: Account) => {
    const s = status[a.id]
    return !!s && s !== 'unknown' && !s.signedIn
  }
  const ready = mine.some((a) => !signedOut(a))
  const [check, setCheck] = useState<ClientCheck | null>(null)
  const [running, setRunning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [adding, setAdding] = useState(false)
  const [signIn, setSignIn] = useState<Account | null>(null)

  /** Asks how this device can install it, then shows the command or the steps. */
  const ask = async () => {
    setBusy(true)
    setFailed(false)
    setCheck(await clientsCheck(client, true).catch(() => null))
    setBusy(false)
  }
  const onExit = useCallback(
    (code: number | null) => {
      setFailed(code !== 0)
      if (code === 0) {
        setRunning(false)
        setCheck(null)
        toast.success(t('toast.installed', { name }))
      }
      void useSetup.getState().loadAgents()
    },
    [name, t]
  )
  const run = useCallback(
    (cols: number, rows: number, ch: Channel<PtyMessage>) =>
      // A terminal that never starts never exits: count it as a failed run.
      clientsInstall(client, cols, rows, ch).catch((e: unknown) => {
        onExit(null)
        throw e
      }),
    [client, onExit]
  )

  /** A new account on the CLI's existing login may be signed in already. */
  const added = async (a: Account) => {
    await useApp.getState().refreshAccount(a.id)
    const s = useApp.getState().status[a.id]
    if (!s || s === 'unknown' || !s.signedIn) {
      setSignIn(a)
    }
  }

  const line = !allowed
    ? t('policy.notAllowed')
    : needs
      ? t('settings.agents.needs', { version: needs })
      : !installed
        ? t('setup.notInstalled')
        : mine.length > 0
          ? t('settings.agents.accounts', { n: mine.length })
          : t('setup.installed')
  return (
    <li className="flex flex-col gap-2 border-b border-border py-2 last:border-0">
      <div className="flex items-center gap-3">
        <ClientBadge client={client} size={22} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[14px] font-medium">
            {name}
            {!TRIED.includes(client) && (
              <Tip label={t('settings.agents.betaHint')}>
                <span
                  tabIndex={0}
                  className="rounded border border-input px-1 text-[11px] font-normal text-muted-foreground"
                >
                  {t('settings.agents.beta')}
                </span>
              </Tip>
            )}
          </div>
          <div className="truncate text-[12.5px] text-faint">{line}</div>
        </div>
        {!allowed ? null : !installed || needs ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy || running}
            aria-label={`${t(installed ? 'settings.agents.update' : 'setup.install')} ${name}`}
            onClick={() => void ask()}
          >
            {t(
              running ? 'setup.installing' : installed ? 'settings.agents.update' : 'setup.install'
            )}
          </Button>
        ) : ready ? (
          <span className="text-[13px] text-green">{t('settings.agents.ready')}</span>
        ) : (
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label={`${t('accounts.signIn')} ${name}`}
            onClick={() => (mine[0] ? setSignIn(mine[0]) : setAdding(true))}
          >
            {t('accounts.signIn')}
          </Button>
        )}
      </div>
      {failed && <p className="text-[13px] text-caution">{t('setup.installFailed')}</p>}
      {check?.method && !running && (
        <ConsentDialog
          consent={{ kind: 'install', command: check.method.command }}
          clientName={name}
          onConfirm={() => setRunning(true)}
          onCancel={() => setCheck(null)}
        />
      )}
      {check && !check.method && (
        <>
          {check.commands.length > 0 && (
            <InstallSteps
              check={check}
              onCheckAgain={() => {
                setCheck(null)
                void useSetup.getState().loadAgents()
              }}
            />
          )}
          <Button
            type="button"
            size="xs"
            variant="link"
            className="self-start"
            onClick={() => void openLink(docs)}
          >
            {t('settings.agents.docs')}
          </Button>
        </>
      )}
      {running && (
        <div className="h-[220px] overflow-hidden rounded-lg border border-input bg-background">
          <Terminal open={run} onExit={onExit} />
        </div>
      )}
      {adding && (
        <AccountDialog
          open
          editing={null}
          client={client}
          onOpenChange={(o) => !o && setAdding(false)}
          onAdded={(a) => void added(a)}
        />
      )}
      {signIn && <SignInDialog account={signIn} onClose={() => setSignIn(null)} />}
    </li>
  )
}
