/**
 * Settings → Connections (Phase 4 §6.7.3): one list of servers, with the agents and projects each
 * is on for and how its sign-in stands. The CLIs do the writing and the signing in; the same list
 * shows what the user set up in a CLI without Nexum, read only.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import {
  marketItems,
  mcpServersList,
  mcpServersRemove,
  type Account,
  type ApiError,
  type ConnectorHealth,
  type MarketItem,
  type SharedServer
} from '../../../lib/api'
import { errorText, toastError } from '../../../lib/toast'
import { useApp } from '../../../stores/app'
import { useReply } from '../../issues/useReply'
import { ServiceLogo } from '../../market/ServiceLogo'
import { TerminalQueueDialog } from '../../market/TerminalQueueDialog'
import { McpServerDialog, type Found } from '../../mcp/McpServerDialog'
import { MCP_CLIENTS } from '../../mcp/servers'
import { AskDialog, type Ask } from '../AskDialog'
import { MoreOptions, OptionsMenu, ROWS } from '../rows'

/** What the user should see first when a server stands differently for its accounts. */
const WORST: ConnectorHealth[] = ['needsSignIn', 'failed', 'open', 'signedIn', 'works']

/** The names Nexum gives a server: one a CLI made for itself (`plugin:…`) stays the CLI's. */
const NAME = /^\w[\w-]*$/

/** Each account's own list of servers, as its CLI tells it. */
type Lists = Record<string, MarketItem[]>

/**
 * Reads every account's list, one after another: a CLI starts all its servers to answer.
 * `round` changes to read them again.
 */
function useLists(accounts: Account[], round: number): { lists: Lists; checking: boolean } {
  const [lists, setLists] = useState<Lists>({})
  const [checking, setChecking] = useState(true)
  const ids = accounts.map((a) => a.id).join(' ')
  useEffect(() => {
    let current = true
    const readAll = async () => {
      setChecking(true)
      for (const id of ids.split(' ').filter(Boolean)) {
        // An account whose CLI is missing or fails just has no answer here.
        const page = await marketItems(id, 'installed', 'connectors', '', round > 0).catch(
          () => null
        )
        if (!current) {
          return
        }
        if (page) {
          setLists((now) => ({ ...now, [id]: page.items }))
        }
      }
      setChecking(false)
    }
    void readAll()
    return () => {
      current = false
    }
  }, [ids, round])
  return { lists, checking }
}

/** The section. */
export function McpServersSection() {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const projects = useApp((s) => s.projects)
  const { data, error, reload } = useReply('mcp', mcpServersList)
  const [round, setRound] = useState(0)
  const able = accounts.filter((a) => MCP_CLIENTS.includes(a.client))
  // A CLI starts all its servers to answer, so it is asked only when there is something to tell:
  // a server of the app's, or the others opened.
  const [open, setOpen] = useState(false)
  const reading = open || !!data?.length
  const { lists, checking } = useLists(reading ? able : [], round)
  // The dialog: a server to change, 'new', or closed.
  const [editing, setEditing] = useState<SharedServer | Found | 'new' | null>(null)
  const [signIn, setSignIn] = useState<{ name: string; accounts: Account[] } | null>(null)
  // The accounts that got a server just now: those that need a sign-in are asked at once.
  const [added, setAdded] = useState<{ name: string; ids: string[] } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const refresh = useCallback(() => {
    reload()
    setRound((n) => n + 1)
  }, [reload])

  const healthOf = (id: string, name: string) => lists[id]?.find((i) => i.name === name)?.health
  const asked =
    added && !checking
      ? accounts.filter(
          (a) => added.ids.includes(a.id) && healthOf(a.id, added.name) === 'needsSignIn'
        )
      : []
  const queue = signIn ?? (added && asked.length > 0 ? { name: added.name, accounts: asked } : null)

  /** Asks, then turns the server off everywhere. */
  const remove = ({ setup: { name }, places }: SharedServer) => {
    const inOpenCode = accounts.some(
      (a) => a.client === 'open_code' && places.some((p) => p.accountId === a.id)
    )
    setAsk({
      title: t('mcp.removeTitle', { name }),
      body: inOpenCode ? t('mcp.removeOpenCode', { name }) : t('mcp.removeBody'),
      yes: t('mcp.remove'),
      run: async () => {
        try {
          const failed = (await mcpServersRemove(name)).find((r) => !r.ok)
          if (failed) {
            toastError({ code: 'market.cli_failed', message: failed.message })
          }
        } catch (e) {
          toastError(e as ApiError)
        }
        refresh()
      }
    })
  }

  const ours = new Set(data?.map((s) => s.setup.name))
  // Servers the CLIs have and Nexum didn't add, each with its accounts.
  const others = new Map<string, { item: MarketItem; on: Account[] }>()
  for (const account of able) {
    for (const item of lists[account.id] ?? []) {
      if (!ours.has(item.name)) {
        const known = others.get(item.name) ?? { item, on: [] }
        others.set(item.name, { ...known, on: [...known.on, account] })
      }
    }
  }

  return (
    <section data-setting="mcp" aria-label={t('settings.mcpTitle')} className="mt-5">
      <header className="flex items-center gap-2 py-2">
        <h3 className="flex-1 text-sm font-semibold">{t('settings.mcpTitle')}</h3>
        {reading && (
          <Button
            size="sm"
            variant="ghost"
            disabled={checking}
            onClick={() => {
              setAdded(null)
              refresh()
            }}
          >
            {checking ? t('mcp.checking') : t('mcp.checkAgain')}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
          {t('mcp.add')}
        </Button>
      </header>
      {error && <p className="text-[13px] text-red">{errorText(error)}</p>}
      {data?.length === 0 && (
        <p className="pb-3 text-[13px] text-muted-foreground">{t('mcp.noneHint')}</p>
      )}
      <ul className={ROWS}>
        {data?.map((server) => {
          const { setup, places, missing } = server
          const on = accounts.filter((a) => places.some((p) => p.accountId === a.id))
          const inProjects = projects.filter((p) => places.some((x) => x.projectId === p.id))
          const health = (a: Account) => healthOf(a.id, setup.name)
          const needs = on.filter((a) => health(a) === 'needsSignIn')
          return (
            <Row
              key={setup.name}
              name={setup.name}
              detail={setup.target}
              on={on}
              where={
                inProjects.length > 0
                  ? inProjects.map((p) => p.name).join(', ')
                  : t('mcp.allProjects')
              }
              warning={missing.length > 0 && t('mcp.missing', { names: missing.join(', ') })}
              health={WORST.find((h) => on.some((a) => health(a) === h))}
              onSignIn={() => setSignIn({ name: setup.name, accounts: needs })}
              onFix={() => setEditing(server)}
            >
              <OptionsMenu label={t('accounts.menu', { name: setup.name })}>
                <DropdownMenuItem onSelect={() => setEditing(server)}>
                  {t('mcp.edit')}
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => remove(server)}>
                  {t('mcp.remove')}
                </DropdownMenuItem>
              </OptionsMenu>
            </Row>
          )
        })}
      </ul>
      <MoreOptions title={t('mcp.others')} onOpen={() => setOpen(true)}>
        <p className="py-2 text-settings-detail text-muted-foreground">
          {t(others.size > 0 ? 'mcp.othersHint' : checking ? 'mcp.checking' : 'mcp.none')}
        </p>
        <ul className={ROWS}>
          {[...others].map(([name, { item, on }]) => (
            <Row key={name} name={name} detail={item.description} on={on} health={item.health}>
              {NAME.test(name) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setEditing({ name, shows: item.description, on: on.map((a) => a.id) })
                  }
                >
                  {t('mcp.manage')}
                </Button>
              )}
            </Row>
          ))}
        </ul>
      </MoreOptions>
      {editing && (
        <McpServerDialog
          server={editing !== 'new' && 'setup' in editing ? editing : null}
          found={editing !== 'new' && 'shows' in editing ? editing : undefined}
          taken={[...ours]}
          onClose={() => setEditing(null)}
          onSaved={(name, ids) => {
            setAdded({ name, ids })
            refresh()
          }}
        />
      )}
      {queue && (
        <SignIn
          {...queue}
          onDone={() => {
            setSignIn(null)
            setAdded(null)
            refresh()
          }}
        />
      )}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </section>
  )
}

/** One server. `children`: what can be done with it. */
function Row(p: {
  name: string
  detail: string
  on: Account[]
  where?: string
  warning?: string | false
  health?: ConnectorHealth
  onSignIn?: () => void
  /** Opens what to change when it doesn't answer. */
  onFix?: () => void
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  // One mark for each agent, however many of its accounts have the server.
  const clients = [...new Set(p.on.map((a) => a.client))]
  return (
    <li aria-label={p.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <ServiceLogo name={p.name} />
      <div className="min-w-40 flex-1">
        <div className="truncate text-sm">{p.name}</div>
        <div className="truncate font-mono text-[12px] text-muted-foreground" title={p.detail}>
          {p.detail}
        </div>
        <div className="text-[13px] text-faint">
          {[
            clients.length > 0
              ? clients.map((c) => t(`clients.${c}`)).join(', ')
              : t('mcp.offEverywhere'),
            ...(p.where && clients.length > 0 ? [p.where] : [])
          ].join(' · ')}
        </div>
        {p.warning && <div className="text-[13px] text-warning">{p.warning}</div>}
      </div>
      <div className="flex flex-none items-center gap-1.5">
        {p.health === 'needsSignIn' && p.onSignIn ? (
          <Button size="sm" variant="outline" onClick={p.onSignIn}>
            {t('mcp.signIn')}
          </Button>
        ) : (
          p.health && (
            <span
              className={
                p.health === 'failed' || p.health === 'needsSignIn'
                  ? 'text-[13px] text-red'
                  : 'text-[13px] text-green'
              }
            >
              {t(`mcp.health.${p.health}`)}
            </span>
          )
        )}
        {p.health === 'failed' && p.onFix && (
          <Button size="sm" variant="outline" onClick={p.onFix}>
            {t('mcp.fix')}
          </Button>
        )}
        {p.children}
      </div>
    </li>
  )
}

/** The CLIs' own sign-ins, one after another; Gemini has one only inside a chat. */
function SignIn({
  name,
  accounts,
  onDone
}: {
  name: string
  accounts: Account[]
  onDone: () => void
}) {
  const { t } = useTranslation()
  const able = accounts.filter((a) => a.client !== 'gemini')
  if (able.length === 0) {
    return (
      <AskDialog
        ask={{
          title: t('mcp.signInTo', { name }),
          body: t('mcp.signInGemini', { name }),
          yes: t('mcp.ok'),
          run: async () => {}
        }}
        onClose={onDone}
      />
    )
  }
  return (
    <TerminalQueueDialog
      accounts={able}
      action={{ kind: 'connectorSignIn', id: name }}
      hint={[t('mcp.signInHint'), able.length > 1 && t('mcp.signInEach')].filter(Boolean).join(' ')}
      onDone={onDone}
    />
  )
}
