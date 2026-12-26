/**
 * The Plugins screen (in Settings): for one CLI and account, what is
 * installed, as rows grouped into Connectors, Plugins and Skills with logos,
 * on/off and Remove; plugin sync (Pro) and the plugins from the user's other
 * computers; and "Add from a source" (a marketplace for Claude and Codex, a
 * URL or npm package for Gemini and OpenCode). Banners cover a missing CLI
 * and a provider with no account.
 */
import { Button } from '@/components/ui/button'
import { toastError } from '../../lib/toast'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Blocks, PlusIcon, Sparkles, TriangleAlertIcon } from 'lucide-react'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'
import { EmptyState } from '../../components/ui/empty-state'
import { Alert, AlertDescription } from '../../components/ui/alert'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { Switch } from '../../components/ui/switch'
import * as api from '../../lib/api'
import type { Account, MarketItem, SyncedPlugin, TerminalAction } from '../../lib/api'
import { useApp } from '../../stores/app'
import { targetAccounts, useMarket } from '../../stores/market'
import { useSync } from '../../stores/sync'
import { AccountDialog } from '../accounts/AccountDialog'
import { SharedConfigDialog } from '../accounts/SharedConfigDialog'
import { SignInDialog } from '../accounts/SignInDialog'
import { RailPageHeader, RailPageSearch } from '../rail/RailPage'
import { AccountPicker } from './AccountPicker'
import { AddMenu } from './AddMenu'
import { ConnectorCatalog } from './ConnectorCatalog'
import { ConsentDialog } from './ConsentDialog'
import { DetailPanel } from './DetailPanel'
import { InstallFromSource } from './InstallFromSource'
import { InstalledList } from './InstalledList'
import { MarketplacesView } from './MarketplacesView'
import { OpenCodeUninstallDialog } from './OpenCodeUninstallDialog'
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

/** The Skills page has a search box from this many skills on. */
const SEARCH_FROM = 8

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
  const syncReady = useSync((s) => !!s.status?.signedIn && !!s.status.deviceReady)
  const m = useMarket()
  const accounts = allAccounts.filter((a) => a.client === m.client)
  const accountId = m.accountByClient[m.client]
  const [adding, setAdding] = useState(false)
  const [links, setLinks] = useState(false)
  const [sharing, setSharing] = useState(false)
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
        (i) => i.installed && (!skillsOnly || (!i.kinds.plugin && !i.kinds.connector))
      ),
    [m.page, skillsOnly]
  )
  const found = useMemo(() => items.filter((i) => i.name.toLowerCase().includes(q)), [items, q])
  const here = new Set(items.map((i) => syncKey(m.client, i)))
  const elsewhere = skillsOnly
    ? []
    : sync.synced.filter((p) => !here.has(p.itemId) && p.name.toLowerCase().includes(q))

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
      <RailPageHeader
        title={t(skillsOnly ? 'rail.pages.skills' : 'rail.pages.plugins')}
        actions={
          <>
            {hasAccount && (!skillsOnly || items.length > SEARCH_FROM) && (
              <RailPageSearch
                label={t(skillsOnly ? 'rail.skills.search' : 'market.searchPlugins')}
                value={query}
                onChange={setQuery}
              />
            )}
            <AccountPicker />
            {skillsOnly && current && (
              <Button type="button" onClick={() => setLinks(true)} size="sm">
                <PlusIcon aria-hidden />
                {t('market.catalog.add')}
              </Button>
            )}
            {!skillsOnly && current && (
              <AddMenu
                account={current}
                onSource={() => setSourceFor(m.client)}
                onDone={() => void load(true)}
              />
            )}
          </>
        }
      />
      <div className="flex min-h-0 flex-1">
        <div ref={setScroller} className="min-w-0 flex-1 overflow-y-auto px-6 pb-6">
          {!hasAccount ? (
            <EmptyState
              icon={skillsOnly ? Sparkles : Blocks}
              title={t('market.noAccounts', { client: clientName })}
              className="h-full"
            >
              <Button type="button" onClick={() => setAdding(true)} size="sm">
                {t('market.addAccount', { client: clientName })}
              </Button>
            </EmptyState>
          ) : (
            <>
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
              {m.page?.cliMissing && (
                <Alert variant="warning" className="mt-3 text-[13px]">
                  <TriangleAlertIcon aria-hidden />
                  <AlertDescription className="text-[13px]">
                    {t('market.cliMissing', { client: clientName })}
                  </AlertDescription>
                </Alert>
              )}
              {!m.page && m.busy && (
                <DelayedLoadingStatus label={t('market.loading')} className="py-6" />
              )}
              {m.page && !m.checking && found.length === 0 && elsewhere.length === 0 && (
                <EmptyState
                  icon={skillsOnly ? Sparkles : Blocks}
                  title={
                    q
                      ? t('market.empty')
                      : t(skillsOnly ? 'rail.skills.empty' : 'market.emptyInstalled', {
                          client: clientName
                        })
                  }
                />
              )}
              {m.page && m.checking && !skillsOnly && (
                <DelayedLoadingStatus label={t('market.checking')} className="pt-4" />
              )}
              <InstalledList
                items={found}
                elsewhere={elsewhere}
                busy={m.busy}
                onOpen={(item) => void m.select(item.id)}
                onToggle={toggle}
                onRemove={(item) => void remove(item)}
                plain={skillsOnly}
                onInstall={(p) => void m.select(p.itemId)}
                scrollElement={scroller}
              />
              {current && m.page && !skillsOnly && !q && (
                <ConnectorCatalog
                  account={current}
                  installed={items}
                  onDone={() => void load(true)}
                />
              )}
              {skillsOnly && m.client === 'claude' && accounts.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-3 -ml-2.5"
                  onClick={() => setSharing(true)}
                >
                  {t('market.share.between')}
                </Button>
              )}
              {!skillsOnly && (
                <div className="flex items-center gap-3.5 mt-6 border-t border-border py-3.5">
                  <div className="min-w-0 flex-1">
                    {t('market.syncTitle')}
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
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
            </>
          )}
        </div>
        {hasAccount && <DetailPanel onTerminal={setTerminal} />}
      </div>
      {fromSource && (
        <Dialog open onOpenChange={(o) => !o && setSourceFor(null)}>
          <DialogContent>
            <DialogTitle>{t('market.addFromSource')}</DialogTitle>
            {withMarketplaces ? (
              <MarketplacesView />
            ) : (
              <InstallFromSource
                client={m.client}
                onInstall={(id) => {
                  setSourceFor(null)
                  if (m.client === 'gemini') {
                    setTerminal({ kind: 'install', id })
                  } else {
                    setNpmPending(id)
                  }
                }}
              />
            )}
          </DialogContent>
        </Dialog>
      )}
      {links && current && (
        <SkillLinksDialog
          account={current}
          onAdded={() => void load(true)}
          onClose={() => setLinks(false)}
        />
      )}
      {sharing && <SharedConfigDialog only="skills" onClose={() => setSharing(false)} />}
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
