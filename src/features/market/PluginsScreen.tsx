/**
 * The Plugins screen (in Settings): for one CLI and account, what is
 * installed, as rows grouped into Connectors, Plugins and Skills with logos,
 * on/off and Remove; plugin sync (Pro) and the plugins from the user's other
 * computers; and "Add from a source" (a marketplace for Claude and Codex, a
 * URL or npm package for Gemini and OpenCode). Banners cover a missing CLI
 * and a provider with no account.
 */
import { toastError } from '../../lib/toast'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PlusIcon } from '../../components/icons'
import { Blocks, Sparkles, TriangleAlertIcon } from 'lucide-react'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'
import { EmptyState } from '../../components/ui/empty-state'
import { Alert, AlertDescription } from '../../components/ui/alert'
import { Switch } from '../../components/ui/switch'
import * as api from '../../lib/api'
import type { Account, MarketItem, SyncedPlugin, TerminalAction } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { targetAccounts, useMarket } from '../../stores/market'
import { useSync } from '../../stores/sync'
import { AccountDialog } from '../accounts/AccountDialog'
import { SignInDialog } from '../accounts/SignInDialog'
import { AccountPicker } from './AccountPicker'
import { ConnectorActions } from './ConnectorActions'
import { ConnectorCatalog } from './ConnectorCatalog'
import { ConsentDialog } from './ConsentDialog'
import { DetailPanel } from './DetailPanel'
import { InstallFromSource } from './InstallFromSource'
import { InstalledList } from './InstalledList'
import { MarketplacesView } from './MarketplacesView'
import { OpenCodeUninstallDialog } from './OpenCodeUninstallDialog'
import { ProviderTabs } from './ProviderTabs'
import { SkillLinksDialog } from './SkillLinksDialog'
import { TerminalQueueDialog } from './TerminalQueueDialog'

/** What plugin sync stores an item by: Gemini installs by URL, the rest by id. */
const syncKey = (client: api.ClientKind, item: MarketItem) =>
  client === 'gemini' ? (item.url ?? item.id) : item.id

/** Plugin sync's switch and the list of plugins from other computers, for `client`. */
function usePluginSync(client: api.ClientKind) {
  const [on, setOn] = useState(false)
  const [synced, setSynced] = useState<SyncedPlugin[]>([])
  // Bumped to read the switch and the list again.
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const isOn = await api.marketSyncGet()
        const list = isOn ? await api.marketSynced(client) : []
        if (live) {
          setOn(isOn)
          setSynced(list)
        }
      } catch (e) {
        toastError(e as api.ApiError)
      }
    })()
    return () => {
      live = false
    }
  }, [client, tick])
  /** Flips the switch, then re-reads the installed list so it gets recorded. */
  const toggle = async (next: boolean) => {
    try {
      await api.marketSyncSet(next)
      await useMarket.getState().load(true)
      reload()
    } catch (e) {
      toastError(e as api.ApiError)
    }
  }
  return { on, synced, reload, toggle }
}

/**
 * The whole screen: the Plugins rail page, or with `only="skills"` the Skills page, which lists
 * the installed skills with a search and leaves browsing and plugin sync to Plugins (spec 4.5).
 */
export function PluginsScreen({ only }: { only?: 'skills' } = {}) {
  const { t } = useTranslation()
  const skillsOnly = only === 'skills'
  const [query, setQuery] = useState('')
  const allAccounts = useApp((s) => s.accounts)
  const refreshAccount = useApp((s) => s.refreshAccount)
  const syncReady = useSync((s) => !!s.status?.enabled && !!s.status.deviceReady)
  const m = useMarket()
  const accounts = allAccounts.filter((a) => a.client === m.client)
  const accountId = m.accountByClient[m.client]
  const [adding, setAdding] = useState(false)
  const [links, setLinks] = useState(false)
  // The scroller as state: the windowed installed list needs it once it is attached.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  // The provider whose "Add from a source" box is open; switching provider closes it.
  const [sourceFor, setSourceFor] = useState<api.ClientKind | null>(null)
  const [signIn, setSignIn] = useState<Account | null>(null)
  const [terminal, setTerminal] = useState<TerminalAction | null>(null)
  const [ocUninstall, setOcUninstall] = useState<string | null>(null)
  // An npm package typed into the OpenCode field, waiting for the npm warning's OK.
  const [npmPending, setNpmPending] = useState<string | null>(null)
  const clientName = t(`clients.${m.client}`)
  const current = accounts.find((a) => a.id === accountId)
  const sync = usePluginSync(m.client)

  // Pick the provider's first account once one exists (also after adding one here).
  const { setClient, load, loadMarketplaces } = m
  const hasAccount = accounts.length > 0
  useEffect(() => {
    if (!accountId && hasAccount) {
      setClient(m.client)
    }
  }, [accountId, hasAccount, m.client, setClient])

  useEffect(() => {
    void load()
  }, [load, accountId, m.client])

  const withMarketplaces = m.client === 'claude' || m.client === 'codex'
  const fromSource = sourceFor === m.client
  useEffect(() => {
    if (fromSource && withMarketplaces) {
      void loadMarketplaces()
    }
  }, [loadMarketplaces, fromSource, withMarketplaces, accountId])

  // Memoized: the windowed list keeps the same rows until the page changes.
  const q = query.trim().toLowerCase()
  const items = useMemo(
    () =>
      (m.page?.items ?? []).filter(
        (i) =>
          i.installed &&
          (!skillsOnly ||
            (!i.kinds.plugin && !i.kinds.connector && i.name.toLowerCase().includes(q)))
      ),
    [m.page, skillsOnly, q]
  )
  const here = new Set(items.map((i) => syncKey(m.client, i)))
  const elsewhere = skillsOnly ? [] : sync.synced.filter((p) => !here.has(p.itemId))

  /** On/off for one row. */
  const toggle = (item: MarketItem) =>
    void m.run({ kind: item.enabled === false ? 'enable' : 'disable', id: item.id })
  /** Remove for one row; OpenCode has no uninstall command, so it shows how. */
  const remove = async (item: MarketItem) => {
    if (m.client === 'open_code') {
      return setOcUninstall(item.id)
    }
    await m.run(
      item.verbs.includes('remove')
        ? { kind: 'connectorRemove', name: item.name }
        : { kind: 'uninstall', id: item.id }
    )
    sync.reload()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Orca's rail page band (spec 4.5), then the provider tabs. */}
      <header className="border-b border-border">
        <div className="flex h-13 shrink-0 items-center gap-3 border-b border-border pr-[max(1.5rem,calc(var(--wc)+0.75rem))] pl-6">
          <h2 className="text-[15px] font-semibold">
            {skillsOnly ? t('rail.pages.skills') : t('rail.pages.plugins')}
          </h2>
          <AccountPicker accounts={accounts} />
          {skillsOnly && current && (
            <button
              type="button"
              onClick={() => setLinks(true)}
              className="ml-auto rounded-md bg-default px-2.5 py-1 text-[12.5px] hover:bg-secondary"
            >
              {t('market.share.links')}
            </button>
          )}
          {skillsOnly && (
            <input
              type="search"
              aria-label={t('rail.skills.search')}
              placeholder={t('rail.skills.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={cn(
                'h-7 w-56 rounded-md border border-input bg-transparent px-2 text-[12.5px] outline-none placeholder:text-faint focus:border-muted-foreground',
                !current && 'ml-auto'
              )}
            />
          )}
          {hasAccount && !skillsOnly && (
            <button
              type="button"
              aria-expanded={fromSource}
              onClick={() => setSourceFor(fromSource ? null : m.client)}
              className="ml-auto flex items-center gap-1.5 rounded-lg bg-default px-3 py-1.5 text-[13.5px] hover:bg-secondary"
            >
              <PlusIcon width={12} height={12} />
              {t('market.addFromSource')}
            </button>
          )}
        </div>
        <div className="px-6">
          <ProviderTabs value={m.client} onChange={setClient} />
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <div ref={setScroller} className="min-w-0 flex-1 overflow-y-auto px-6 pb-6">
          {!hasAccount ? (
            <div className="mt-6 flex items-center gap-3 rounded-[10px] border border-input bg-surface px-4 py-3 text-[13.5px] text-muted-foreground">
              {t('market.noAccounts', { client: clientName })}
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="ml-auto rounded-[7px] bg-primary px-3 py-1 font-semibold text-primary-foreground"
              >
                {t('market.addAccount', { client: clientName })}
              </button>
            </div>
          ) : (
            <>
              {fromSource && (
                <div className="mt-4 rounded-[10px] border border-border">
                  {withMarketplaces ? (
                    <MarketplacesView />
                  ) : (
                    <div className="pt-3">
                      <InstallFromSource
                        client={m.client}
                        onInstall={(id) =>
                          m.client === 'gemini'
                            ? setTerminal({ kind: 'install', id })
                            : setNpmPending(id)
                        }
                      />
                    </div>
                  )}
                </div>
              )}
              {npmPending && (
                <div className="mt-3 max-w-[560px]">
                  <ConsentDialog
                    consent={{ kind: 'npm' }}
                    clientName={clientName}
                    onConfirm={() => {
                      setNpmPending(null)
                      void m.run({ kind: 'install', id: npmPending, accept: null })
                    }}
                    onCancel={() => setNpmPending(null)}
                  />
                </div>
              )}
              {!skillsOnly && (
                <div className="flex items-center gap-3.5 border-b border-border py-3.5">
                  <div className="min-w-0 flex-1">
                    {t('market.syncTitle')}
                    <span className="ml-1.5 rounded-[5px] border border-primary/40 px-1.5 text-[11px] font-semibold text-primary">
                      {t('market.pro')}
                    </span>
                    <p className="mt-0.5 text-[13.5px] text-muted-foreground">
                      {syncReady ? t('market.syncBody') : t('market.syncOff')}
                    </p>
                  </div>
                  <Switch
                    aria-label={t('market.syncTitle')}
                    checked={sync.on}
                    disabled={!syncReady && !sync.on}
                    onCheckedChange={(v) => void sync.toggle(v)}
                  />
                </div>
              )}
              {m.page?.cliMissing && (
                <Alert variant="warning" className="mt-3 text-[13px]">
                  <TriangleAlertIcon aria-hidden />
                  <AlertDescription className="text-[13px]">
                    {t('market.cliMissing', { client: clientName })}
                  </AlertDescription>
                </Alert>
              )}
              {current && !skillsOnly && (
                <div className="mt-3 flex justify-end">
                  <ConnectorActions account={current} onDone={() => void load(true)} />
                </div>
              )}
              {!m.page && m.busy && (
                <DelayedLoadingStatus label={t('market.loading')} className="py-6" />
              )}
              {m.page && items.length === 0 && elsewhere.length === 0 && (
                <EmptyState
                  icon={skillsOnly ? Sparkles : Blocks}
                  title={
                    skillsOnly
                      ? t('rail.skills.empty', { client: clientName })
                      : t('market.emptyInstalled', { client: clientName })
                  }
                />
              )}
              <InstalledList
                items={items}
                elsewhere={elsewhere}
                busy={m.busy}
                onOpen={(item) => void m.select(item.id)}
                onToggle={toggle}
                onRemove={(item) => void remove(item)}
                onInstall={(p) => void m.select(p.itemId)}
                scrollElement={scroller}
              />
              {current && m.page && !skillsOnly && (
                <ConnectorCatalog
                  account={current}
                  installed={items}
                  onDone={() => void load(true)}
                />
              )}
            </>
          )}
        </div>
        {hasAccount && <DetailPanel onTerminal={setTerminal} />}
      </div>
      {links && current && (
        <SkillLinksDialog
          account={current}
          onAdded={() => void load(true)}
          onClose={() => setLinks(false)}
        />
      )}
      {adding && (
        <AccountDialog
          open
          editing={null}
          client={m.client}
          onOpenChange={(o) => !o && setAdding(false)}
          onAdded={(a) => (a.configDir === null ? void refreshAccount(a.id) : setSignIn(a))}
        />
      )}
      {terminal && (
        <TerminalQueueDialog
          accounts={targetAccounts(m, allAccounts)}
          action={terminal}
          intro={
            terminal.kind === 'install' ? t('market.geminiIntro', { url: terminal.id }) : undefined
          }
          hint={
            terminal.kind !== 'setup'
              ? undefined
              : t(m.client === 'claude' ? 'market.setupHint' : 'market.setupHintAsk')
          }
          onDone={(results) => {
            if (terminal.kind === 'install') {
              m.recordResults(results)
            }
            setTerminal(null)
            void load(true)
            if (m.selected) {
              void m.select(m.selected.item.url ?? m.selected.item.id, true)
            }
          }}
        />
      )}
      {ocUninstall && current && (
        <OpenCodeUninstallDialog
          accountId={current.id}
          pkg={ocUninstall}
          onClose={() => {
            setOcUninstall(null)
            void load(true)
          }}
        />
      )}
      {signIn && <SignInDialog account={signIn} onClose={() => setSignIn(null)} />}
    </div>
  )
}
