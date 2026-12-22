/**
 * An MCP App in the chat (Phase 4 §6.2.12): the page a tool's result came with, in a sealed frame.
 * It has no access to Nexum, the user's files or the network, except the servers its own server
 * declared (`src-tauri/src/mcp_frame.rs`). A tool it wants to run is asked about first, a link
 * opens only on a click, and nothing it does reaches the agent.
 * The full-screen box in the top layer follows Orca's (https://github.com/stablyai/orca), MIT,
 * Copyright (c) 2026 Lovecast Inc.
 */
import { Maximize2, Minimize2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import * as api from '../../../lib/api'
import type { Value } from '../../../lib/bindings'
import { cn } from '../../../lib/cn'
import { currentTheme, useTheme } from '../../../lib/theme'
import { ConfirmDialog, type Confirm } from '../../scm/ConfirmDialog'
import { createHost, type HostContext } from './host'

/** The height until the page says its own, and the least and most it can take. */
const HEIGHT = 320
const MIN = 80
const MAX = 2000

/** The protocol's colour and font names, and Nexum's for them. */
const STYLES: Record<string, string> = {
  '--color-background-primary': '--background',
  '--color-background-secondary': '--card',
  '--color-text-primary': '--foreground',
  '--color-text-secondary': '--muted',
  '--color-text-danger': '--danger',
  '--color-border-primary': '--border',
  '--color-border-secondary': '--input',
  '--color-ring-primary': '--ring',
  '--font-sans': '--font-sans',
  '--font-mono': '--font-mono',
  '--border-radius-md': '--radius'
}

/** Nexum's colours now, under the protocol's names. */
function styleVariables(): Record<string, string> {
  const css = getComputedStyle(document.documentElement)
  const pairs = Object.entries(STYLES).map(([to, from]) => [to, css.getPropertyValue(from).trim()])
  return Object.fromEntries(pairs.filter(([, value]) => value))
}

/** The page `file` keeps, for chat `sessionId`. Shows nothing where the page isn't on this device. */
export function McpApp(p: { sessionId: string; server: string; file: string }) {
  const { t } = useTranslation()
  const [view, setView] = useState<api.McpAppView | null>(null)
  // Each opening is a new page: an address works once.
  const [opening, setOpening] = useState(0)
  const [stopped, setStopped] = useState(false)
  useEffect(() => {
    let current = true
    api.mcpAppOpen(p.file, currentTheme() === 'dark').then(
      (v) => current && setView(v),
      () => {}
    )
    return () => {
      current = false
    }
  }, [p.file, opening])

  if (stopped) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-[13px] text-muted-foreground">
        <span>{t('chat.app.stopped', { server: p.server })}</span>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setView(null)
            setStopped(false)
            setOpening(opening + 1)
          }}
        >
          {t('chat.app.show')}
        </Button>
      </div>
    )
  }
  return (
    view && (
      <Frame
        key={view.url}
        sessionId={p.sessionId}
        view={view}
        onStopped={() => setStopped(true)}
      />
    )
  )
}

/** The frame of one opened page and what it may ask for. */
function Frame(p: { sessionId: string; view: api.McpAppView; onStopped: () => void }) {
  const { t, i18n } = useTranslation()
  const { sessionId, view } = p
  const theme = useTheme()
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const loads = useRef(0)
  const host = useRef<ReturnType<typeof createHost> | null>(null)
  const [height, setHeight] = useState(HEIGHT)
  const [full, setFull] = useState(false)
  // Tools the page wants to run, each waiting for the user; the first is shown.
  const [asks, setAsks] = useState<(Confirm & { answer: (yes: boolean) => void })[]>([])
  // What the host reads later, without starting it again.
  const live = useRef({ theme, language: i18n.language, full, t })
  live.current = { theme, language: i18n.language, full, t }

  // Before the frame's page can send anything.
  useLayoutEffect(() => {
    const open = new Set<(yes: boolean) => void>()
    /** Asks the user whether the page may run `tool` with exactly these arguments. */
    const allowed = (tool: string, args: unknown) =>
      new Promise<boolean>((resolve) => {
        const answer = (yes: boolean) => {
          open.delete(answer)
          resolve(yes)
        }
        open.add(answer)
        // The question would be under a full-screen page.
        setFull(false)
        const { t } = live.current
        setAsks((list) => [
          ...list,
          {
            title: t('chat.app.ask', { server: view.server, tool }),
            text: t('chat.app.askText'),
            detail: JSON.stringify(args, null, 2),
            careful: true,
            confirm: t('chat.app.run'),
            cancel: t('common.cancel'),
            run: () => answer(true),
            answer
          }
        ])
      })
    const context = (): HostContext => ({
      theme: live.current.theme,
      styles: { variables: styleVariables() },
      displayMode: live.current.full ? 'fullscreen' : 'inline',
      availableDisplayModes: ['inline', 'fullscreen'],
      platform: 'desktop',
      locale: live.current.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(view.definition ? { toolInfo: { tool: view.definition } } : {})
    })
    const h = createHost({
      // The page has no origin to name; only this frame gets it, and it can't be led elsewhere.
      post: (message) => frame.current?.contentWindow?.postMessage(message, '*'),
      context,
      input: view.input,
      result: view.result,
      callTool: async (tool, args) => {
        if (!(await allowed(tool, args))) {
          throw new Error('Declined by the user.')
        }
        const request = { type: 'call_tool' as const, tool, arguments: args as Value }
        return api.sessionsMcpApp(sessionId, view.server, request)
      },
      readResource: (uri) =>
        api.sessionsMcpApp(sessionId, view.server, { type: 'read_resource', uri }),
      openLink: async (url) => {
        // On a click in the page, not by a page that opens links as it loads.
        if (document.activeElement !== frame.current || !navigator.userActivation?.isActive) {
          throw new Error('Links open only from a click in the app.')
        }
        await api.openLink(url)
      },
      onHeight: (n) =>
        !live.current.full &&
        Number.isFinite(n) &&
        setHeight(Math.round(Math.min(MAX, Math.max(MIN, n)))),
      setMode: (on) => {
        live.current.full = on
        setFull(on)
      }
    })
    host.current = h
    const receive = (e: MessageEvent) => {
      if (e.source !== null && e.source === frame.current?.contentWindow) {
        h.receive(e.data)
      }
    }
    window.addEventListener('message', receive)
    return () => {
      window.removeEventListener('message', receive)
      h.dispose()
      open.forEach((answer) => answer(false))
      setAsks([])
    }
  }, [sessionId, view])

  useEffect(() => host.current?.refresh(), [theme, full, i18n.language])

  // Full screen puts the box in the browser's top layer: moving the frame would start it anew.
  useLayoutEffect(() => {
    const el = box.current
    if (!full || !el) {
      return
    }
    el.popover = 'manual'
    el.showPopover()
    return () => {
      el.hidePopover()
      el.popover = null
    }
  }, [full])

  const title = t('chat.app.title', { server: view.server })
  const label = t(full ? 'chat.app.smaller' : 'chat.app.larger')
  return (
    // Keeps its place while the page is full screen, so the chat doesn't jump.
    <figure className="m-0" style={full ? { height: height + 28 } : undefined}>
      <div
        ref={box}
        data-esc
        onKeyDown={(e) => {
          if (e.key === 'Escape' && full) {
            e.stopPropagation()
            setFull(false)
          }
        }}
        className={cn(
          'flex flex-col',
          full && 'fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-background p-3'
        )}
      >
        <figcaption className="flex h-7 flex-none items-center gap-2 text-[13px] text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <Button size="icon-xs" variant="ghost" aria-label={label} onClick={() => setFull(!full)}>
            {full ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
          </Button>
        </figcaption>
        <iframe
          ref={frame}
          title={title}
          src={view.url}
          // Never allow-same-origin: without an origin the page can't reach Nexum's.
          sandbox="allow-scripts allow-forms"
          onLoad={() => {
            // A second load is the page trying to leave, or the frame moved: its address is spent.
            if (++loads.current > 1) {
              p.onStopped()
            }
          }}
          className={cn(
            'block w-full bg-transparent',
            view.border ? 'rounded-lg border border-border' : 'border-0',
            full && 'min-h-0 flex-1'
          )}
          style={{ colorScheme: theme, height: full ? undefined : height }}
        />
      </div>
      <ConfirmDialog
        confirm={asks[0] ?? null}
        onClose={() => {
          const [ask, ...rest] = asks
          setAsks(rest)
          // Run answers yes right after this; closing any other way is a no.
          queueMicrotask(() => ask?.answer(false))
        }}
      />
    </figure>
  )
}
