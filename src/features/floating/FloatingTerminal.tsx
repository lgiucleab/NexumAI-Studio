/**
 * The floating terminal (Orca's floating workspace, terminals only, spec 6.3.3): a panel over any
 * screen with its own terminal tabs. It is dragged by its tab bar, resized from its edges, and
 * hides without ending what runs in it. ⌥⌘A (Ctrl+Alt+A) or the status bar shows and hides it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Maximize2, Minimize2, Minus, Plus, SquareTerminal, X } from 'lucide-react'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/cn'
import { pressed, useKeyText } from '../../lib/keyboard/shortcuts'
import { TerminalView } from '../terminals/TerminalView'
import {
  clamp,
  defaultBounds,
  maximized,
  resize,
  resolve,
  viewport,
  type Bounds,
  type Edge
} from './bounds'
import { floatingKey, useFloating } from './store'

/** `label` with the panel's shortcut after it. */
function useWithKeys(label: string): string {
  const keys = useKeyText('floatingTerminal')
  return keys ? `${label} (${keys})` : label
}

/** Where each edge's handle is. Corners come last, over the edges they join. */
const HANDLES: Record<Edge, string> = {
  n: 'inset-x-2 top-0 h-1.5 cursor-ns-resize',
  s: 'inset-x-2 bottom-0 h-1.5 cursor-ns-resize',
  e: 'inset-y-2 right-0 w-1.5 cursor-ew-resize',
  w: 'inset-y-2 left-0 w-1.5 cursor-ew-resize',
  ne: 'top-0 right-0 size-3 cursor-nesw-resize',
  nw: 'top-0 left-0 size-3 cursor-nwse-resize',
  se: 'right-0 bottom-0 size-3 cursor-nwse-resize',
  sw: 'bottom-0 left-0 size-3 cursor-nesw-resize'
}

/** Listens for the shortcut anywhere, a terminal included, and draws the panel while it shows. */
export function FloatingTerminal() {
  const open = useFloating((s) => s.open)
  useEffect(() => {
    /** Not over a dialog, which keeps the keyboard; AltGr+A types a letter on some layouts. */
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        !pressed('floatingTerminal', e) ||
        document.querySelector('[role="dialog"],[role="alertdialog"]')
      ) {
        return
      }
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) {
        useFloating.getState().toggle()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])
  return open ? <Panel /> : null
}

/** The panel's rectangle: the user's place (or the first one) in the window as it is now. */
function useBounds() {
  const place = useFloating((s) => s.place)
  const full = useFloating((s) => s.full)
  const [view, setView] = useState(viewport)
  /** The rectangle while the pointer moves it; the store gets it once it is let go. */
  const [live, setLive] = useState<Bounds | null>(null)
  useEffect(() => {
    const onResize = () => setView(viewport())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const kept = place ? resolve(place, view) : defaultBounds(view)
  return { bounds: full ? maximized(view) : (live ?? kept), setLive }
}

/** The open panel. */
function Panel() {
  const { t } = useTranslation()
  const hideLabel = useWithKeys(t('floating.hide'))
  const { tabs, active, full, add, select, close, toggle, setFull, move } = useFloating()
  const { bounds, setLive } = useBounds()
  // The keyboard goes back to where it was once the panel hides.
  const before = useRef(document.activeElement)
  useEffect(() => {
    const el = before.current
    return () => {
      if (el instanceof HTMLElement && el.isConnected) {
        el.focus()
      }
    }
  }, [])

  /** Follows the pointer from here until it is let go; `edge` null moves the whole panel. */
  const pull = (e: PointerEvent<HTMLElement>, edge: Edge | null) => {
    if (e.button !== 0 || full || (!edge && (e.target as HTMLElement).closest('button'))) {
      return
    }
    e.preventDefault()
    const el = e.currentTarget
    const from = { x: e.clientX, y: e.clientY }
    let last: Bounds | null = null
    el.setPointerCapture(e.pointerId)
    const onMove = (m: globalThis.PointerEvent) => {
      const [dx, dy] = [m.clientX - from.x, m.clientY - from.y]
      last = edge
        ? resize(bounds, edge, dx, dy, viewport())
        : clamp({ ...bounds, left: bounds.left + dx, top: bounds.top + dy }, viewport())
      setLive(last)
    }
    const stop = new AbortController()
    const onEnd = () => {
      stop.abort()
      if (last) {
        move(last)
      }
      setLive(null)
    }
    el.addEventListener('pointermove', onMove, { signal: stop.signal })
    el.addEventListener('lostpointercapture', onEnd, { signal: stop.signal })
  }

  const sizeLabel = t(full ? 'floating.restore' : 'floating.maximize')
  return (
    <section
      aria-label={t('floating.title')}
      // The Browser hides its page under this panel; it looks again when this changes.
      data-floating-terminal={Object.values(bounds).join(',')}
      style={bounds}
      className="fixed z-40 flex flex-col overflow-hidden rounded-lg border border-border bg-background shadow-2xl"
    >
      <div
        data-testid="floating-bar"
        onPointerDown={(e) => pull(e, null)}
        onDoubleClick={(e) => (e.target as HTMLElement).closest('button') ?? setFull(!full)}
        className="flex h-9 flex-none items-center gap-1 border-b border-border bg-shell-frame px-1.5 select-none"
      >
        <div
          role="tablist"
          aria-label={t('floating.title')}
          className="flex min-w-0 items-center gap-1 overflow-x-auto scrollbar-none"
        >
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={cn(
                'flex flex-none items-center rounded-md text-[13px]',
                tab.id === active ? 'bg-accent text-foreground' : 'text-muted-foreground'
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab.id === active}
                onClick={() => select(tab.id)}
                className="flex items-center gap-1.5 rounded-md py-1 pl-2"
              >
                <SquareTerminal className="size-3.5" aria-hidden />
                {t('sidebar.terminalN', { n: tab.n })}
              </button>
              <button
                type="button"
                aria-label={t('floating.close', { n: tab.n })}
                onClick={() => close(tab.id)}
                className="grid size-6 flex-none place-items-center rounded hover:bg-foreground/10 hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>
        <BarButton label={t('floating.add')} onClick={add}>
          <Plus className="size-3.5" />
        </BarButton>
        <span className="flex-1 self-stretch" />
        <BarButton label={sizeLabel} onClick={() => setFull(!full)}>
          {full ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </BarButton>
        <BarButton label={hideLabel} onClick={toggle}>
          <Minus className="size-3.5" />
        </BarButton>
      </div>
      <div className="min-h-0 flex-1">
        {active && (
          <TerminalView key={active} termKey={floatingKey(active)} onClose={() => close(active)} />
        )}
      </div>
      {!full &&
        (Object.keys(HANDLES) as Edge[]).map((edge) => (
          <div
            key={edge}
            aria-hidden
            data-edge={edge}
            onPointerDown={(e) => pull(e, edge)}
            className={cn('absolute z-10', HANDLES[edge])}
          />
        ))}
    </section>
  )
}

/** A small icon button of the panel's bar. */
function BarButton(props: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  )
}

/** The status bar's button for the panel. */
export function FloatingButton() {
  const { t } = useTranslation()
  const open = useFloating((s) => s.open)
  const toggle = useFloating((s) => s.toggle)
  const label = t(open ? 'floating.hide' : 'floating.open')
  const title = useWithKeys(label)
  return (
    <button
      type="button"
      data-bar-exempt
      aria-label={label}
      title={title}
      onClick={toggle}
      className={cn(
        'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-1 hover:bg-accent/70 hover:text-foreground',
        open && 'bg-accent text-foreground'
      )}
    >
      <SquareTerminal aria-hidden className="size-3" />
      {t('changes.terminal')}
    </button>
  )
}
