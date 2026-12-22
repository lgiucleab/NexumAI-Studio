/**
 * `/mcp` (Phase 4 §6.2.12): the MCP servers of a running chat above its composer, with Sign in,
 * Reconnect and an on/off switch each. The CLI does all of it; Nexum only asks and shows.
 */
import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Switch } from '../../components/ui/switch'
import * as api from '../../lib/api'
import { errorText } from '../../lib/toast'
import { cn } from '../../lib/utils'

/** How often a server that is connecting, or being signed in to, is looked at again. */
const LOOK_MS = 3000
/** How many times in a row: about five minutes, as long as a sign-in page stays open. */
const LOOKS = 100

/** What needs the user first, what is off last. */
const ORDER: api.McpServer['status'][] = [
  'failed',
  'connected',
  'pending',
  'needs_auth',
  'disabled'
]

/** The dot beside a server's name. */
const DOT: Record<api.McpServer['status'], string> = {
  connected: 'bg-success',
  needs_auth: 'bg-warning',
  failed: 'bg-danger',
  pending: 'bg-muted-foreground',
  disabled: 'bg-muted-foreground/40'
}

/** The tray. `running`: the agent works now; its list is read again when that changes. */
export function McpTray(p: { sessionId: string; running: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { sessionId } = p
  // undefined: not read yet; null: the agent isn't running.
  const [servers, setServers] = useState<api.McpServer[] | null>()
  const [error, setError] = useState<string | null>(null)
  // The server an action is running on, and the one being signed in to in the browser.
  const [busy, setBusy] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const [looks, setLooks] = useState(0)
  // Only the latest answer counts: a slow look must not undo what an action just showed.
  const latest = useRef(0)

  const run = useCallback(
    async (action: api.McpAction) => {
      const turn = ++latest.current
      try {
        const got = await api.sessionsMcp(sessionId, action)
        if (turn !== latest.current) {
          return
        }
        setServers(
          got &&
            got.servers.toSorted(
              (a, b) =>
                ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.name.localeCompare(b.name)
            )
        )
        setError(null)
        setSigningIn((name) =>
          got?.servers.some((s) => s.name === name && s.status !== 'connected') ? name : null
        )
        if (got?.url && action.type === 'sign_in') {
          setSigningIn(action.server)
          await api.openLink(got.url)
        }
      } catch (e) {
        if (turn === latest.current) {
          setError(errorText(e as api.ApiError))
        }
      }
    },
    [sessionId]
  )
  useEffect(() => {
    void run({ type: 'list' })
  }, [run, p.running])

  const waiting = signingIn !== null || servers?.some((s) => s.status === 'pending')
  useEffect(() => {
    if (!waiting || busy !== null || looks >= LOOKS) {
      return
    }
    const timer = setTimeout(() => {
      setLooks(looks + 1)
      void run({ type: 'list' })
    }, LOOK_MS)
    return () => clearTimeout(timer)
  }, [waiting, busy, looks, run])

  /** Runs one server's action, its row held meanwhile. */
  async function act(server: string, action: api.McpAction) {
    // Refused here instead of by disabled controls, which would lose the keyboard's place.
    if (busy !== null) {
      return
    }
    setBusy(server)
    setLooks(0)
    await run(action)
    setBusy(null)
  }

  return (
    <section
      data-esc
      aria-label={t('chat.mcp.title')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          p.onClose()
        }
      }}
      className="mx-auto mb-2 w-[calc(100%-36px)] max-w-(--chat-content-max-width) rounded-lg border border-input bg-card text-[13px]"
    >
      <div className="flex items-center border-b border-border py-1 pr-1 pl-3 font-medium">
        <span className="flex-1">{t('chat.mcp.title')}</span>
        <Button
          autoFocus
          size="icon-xs"
          variant="ghost"
          aria-label={t('chat.mcp.close')}
          onClick={p.onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      {error !== null && (
        <p role="alert" className="px-3 py-2 text-danger">
          {error}
        </p>
      )}
      {!servers?.length ? (
        error === null && (
          <p role="status" className="px-3 py-2.5 text-muted-foreground">
            {t(
              servers === undefined
                ? 'chat.mcp.loading'
                : servers
                  ? 'chat.mcp.none'
                  : 'chat.mcp.notRunning'
            )}
          </p>
        )
      ) : (
        <ul className="max-h-64 overflow-y-auto py-1">
          {servers.map((s) => (
            <Row
              key={s.name}
              server={s}
              busy={busy === s.name}
              signingIn={signingIn === s.name}
              onAct={(action) => void act(s.name, action)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

/** One server: its state and what can be done about it. */
function Row(p: {
  server: api.McpServer
  busy: boolean
  signingIn: boolean
  onAct: (action: api.McpAction) => void
}) {
  const { t } = useTranslation()
  const { name, status, tools, error } = p.server
  const state = p.signingIn
    ? t('chat.mcp.signingIn')
    : tools !== null
      ? t('chat.mcp.connected', { n: tools })
      : t(`chat.mcp.status.${status}`)
  const signIn = p.server.can_sign_in && status === 'needs_auth'
  return (
    <li aria-label={name} className="flex min-h-8 items-center gap-2 px-3 py-0.5">
      <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', DOT[status])} />
      <span className="max-w-[45%] shrink-0 truncate">{name}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={error ?? undefined}>
        {error ? [state, error].join(' · ') : state}
      </span>
      {(signIn || (p.server.can_reconnect && status === 'failed')) && (
        <Button
          size="xs"
          variant="outline"
          aria-disabled={p.busy}
          onClick={() => p.onAct({ type: signIn ? 'sign_in' : 'reconnect', server: name })}
        >
          {t(signIn ? 'chat.mcp.signIn' : 'chat.mcp.reconnect')}
        </Button>
      )}
      <Switch
        size="sm"
        aria-label={t('chat.mcp.use', { name })}
        checked={status !== 'disabled'}
        disabled={!p.server.can_toggle}
        pending={p.busy ? 'saving' : undefined}
        onCheckedChange={(enabled) => p.onAct({ type: 'toggle', server: name, enabled })}
      />
    </li>
  )
}
