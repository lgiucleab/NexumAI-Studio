/**
 * Settings → MCP servers (Phase 4 §6.7.3): one list of servers, with the agents and projects each
 * is on for and how its sign-in stands. The CLIs do the writing and the signing in; the same list
 * shows what the user set up in a CLI without Nexum, read only.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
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
import { McpServerDialog } from '../../mcp/McpServerDialog'
import { MCP_CLIENTS } from '../../mcp/servers'
import { AskDialog, type Ask } from '../AskDialog'
import { ROWS } from '../rows'

/** What the user should see first when a server stands differently for its accounts. */
const WORST: ConnectorHealth[] = ['needsSignIn', 'failed', 'open', 'signedIn', 'works']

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
  const { lists, checking } = useLists(able, round)
  // The dialog: a server to change, 'new', or closed.
  const [editing, setEditing] = useState<SharedServer | 'new' | null>(null)
  const [signIn, setSignIn] = useState<{ name: string; accounts: Account[] } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const refresh = useCallback(() => {
    reload()
    setRound((n) => n + 1)
  }, [reload])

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
    <>
      <div data-setting="mcp" className="flex items-start gap-4">
        <p className="flex-1 text-[13.5px] text-muted-foreground">{t('mcp.intro')}</p>
        <Button size="sm" variant="ghost" disabled={checking} onClick={refresh}>
          {checking ? t('mcp.checking') : t('mcp.checkAgain')}
        </Button>
        <Button size="sm" onClick={() => setEditing('new')}>
          {t('mcp.add')}
        </Button>
      </div>
      {error && <p className="text-[13px] text-red">{errorText(error)}</p>}
      {data?.length === 0 && <p className="text-[13.5px] text-faint">{t('mcp.none')}</p>}
      <ul className={ROWS}>
        {data?.map((server) => {
          const { setup, places, missing } = server
          const on = accounts.filter((a) => places.some((p) => p.accountId === a.id))
          const inProjects = projects.filter((p) => places.some((x) => x.projectId === p.id))
          const health = (a: Account) => lists[a.id]?.find((i) => i.name === setup.name)?.health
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
            >
              <Button size="sm" variant="ghost" onClick={() => setEditing(server)}>
                {t('mcp.edit')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => remove(server)}>
                {t('mcp.remove')}
              </Button>
            </Row>
          )
        })}
      </ul>
      {others.size > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium">{t('mcp.others')}</h3>
          <p className="text-settings-detail text-muted-foreground">{t('mcp.othersHint')}</p>
          <ul className={ROWS}>
            {[...others].map(([name, { item, on }]) => (
              <Row key={name} name={name} detail={item.description} on={on} health={item.health} />
            ))}
          </ul>
        </>
      )}
      {editing && (
        <McpServerDialog
          server={editing === 'new' ? null : editing}
          taken={[...ours]}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
      {signIn && (
        <SignIn
          {...signIn}
          onDone={() => {
            setSignIn(null)
            refresh()
          }}
        />
      )}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </>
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
        <div className="text-[12.5px] text-faint">
          {[
            clients.length > 0
              ? clients.map((c) => t(`clients.${c}`)).join(', ')
              : t('mcp.offEverywhere'),
            ...(p.where && clients.length > 0 ? [p.where] : [])
          ].join(' · ')}
        </div>
        {p.warning && <div className="text-[12.5px] text-warning">{p.warning}</div>}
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
      hint={t('mcp.signInHint')}
      onDone={onDone}
    />
  )
}
