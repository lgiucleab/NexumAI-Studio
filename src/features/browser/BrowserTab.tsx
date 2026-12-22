/**
 * A Browser tab of the main area: any web page, in the tab's own native view
 * that Nexum lays over its content area (`pages.ts`, `src-tauri/src/browser/`),
 * with a toolbar (back, forward, reload, the address, the page menu), find on
 * page, the address of the link under the pointer, a chip per local address the project's terminals printed, and,
 * while there is nothing to show, a Run button for its saved commands.
 */
import { ArrowLeftIcon, ArrowRightIcon, RotateCwIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Tip } from '../../components/ui/tooltip'
import type { SavedCommand } from '../../lib/api'
import { cn } from '../../lib/cn'
import { commandName, focusedContent, runsAlone, shownAddress, useApp } from '../../stores/app'
import { zoomLevel } from '../../lib/zoom'
import type { TabContent } from '../../stores/layout'
import { usePanel } from '../../stores/panel'
import { useSettings } from '../../stores/settings'
import { openQuickDialog } from '../quick/dialog'
import { FindRow } from './FindRow'
import { pageKey } from './keys'
import { PageMenu } from './PageMenu'
import {
  closeFind,
  coverPage,
  leavePage,
  movePage,
  placePage,
  runPageKey,
  showPage,
  usePages,
  zoomPage
} from './pages'
import { browsable } from './urls'

/** Between a chip's address and the command that printed it: punctuation, not a string. */
const DOT = ' · '
/** What a native webview can't draw under: modal dialogs, and menus or popovers (checked for overlap). */
const MODALS = '[role="dialog"], [role="alertdialog"]'
const POPPERS = '[data-radix-popper-content-wrapper], [data-floating-terminal]'
const NONE: never[] = []

/** A browser tab. */
type Page = Extract<TabContent, { kind: 'browser' }>

/** Whether two rectangles overlap. */
function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
}

/** Whether anything Nexum draws would sit over `area` (the webview would hide it). */
function covered(area: DOMRect): boolean {
  if (document.querySelector(MODALS)) {
    return true
  }
  return [...document.querySelectorAll(POPPERS)].some((el) =>
    overlaps(el.getBoundingClientRect(), area)
  )
}

/** The element's rectangle in the window's points: CSS pixels, but for the interface zoom. */
function rectOf(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  const by = 1.2 ** zoomLevel()
  return { x: r.left * by, y: r.top * by, width: r.width * by, height: r.height * by }
}

/**
 * Keeps tab `tabId`'s page over `area` showing `src`: loaded when it isn't there yet, moved
 * on every resize, hidden while something covers it and once the tab goes away.
 */
function useWebview(
  area: React.RefObject<HTMLDivElement | null>,
  src: string | null,
  projectId: string,
  tabId: string
) {
  const [hidden, setHidden] = useState(false)
  // A page freed just as its tab came back loads again.
  const asleep = usePages((p) => !!p.asleep[tabId])

  // Radix mounts dialogs, menus and popovers in portals under <body>.
  useEffect(() => {
    const check = () => setHidden(!!area.current && covered(area.current.getBoundingClientRect()))
    // A popper is placed a frame or two after it mounts: look again once it has moved.
    const observer = new MutationObserver(() => {
      check()
      requestAnimationFrame(() => requestAnimationFrame(check))
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      // The floating terminal moves without mounting anything.
      attributeFilter: ['data-floating-terminal']
    })
    check()
    return () => observer.disconnect()
  }, [area])

  const visible = !hidden && src !== null
  useEffect(() => {
    const el = area.current
    if (!visible || !el || !src) {
      return coverPage(tabId)
    }
    showPage(tabId, projectId, src, rectOf(el))
    const place = () => placePage(tabId, rectOf(el))
    const observer = new ResizeObserver(place)
    observer.observe(el)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [visible, src, area, projectId, tabId, asleep])

  // While the right panel's edge is dragged the area moves every frame, faster than a ResizeObserver
  // reports (and a move alone isn't reported at all): follow it frame by frame.
  const resizing = usePanel((s) => s.resizing)
  useEffect(() => {
    const el = area.current
    if (!visible || !resizing || !el) {
      return
    }
    let sent = ''
    let frame = requestAnimationFrame(function follow() {
      const rect = rectOf(el)
      const key = `${rect.x},${rect.y},${rect.width},${rect.height}`
      if (key !== sent) {
        sent = key
        placePage(tabId, rect)
      }
      frame = requestAnimationFrame(follow)
    })
    return () => cancelAnimationFrame(frame)
  }, [visible, resizing, area, tabId])

  // Another tab shown, or another screen: the page must not linger on top.
  useEffect(() => () => leavePage(tabId), [tabId])
}

/** Runs the Browser's shortcuts for tab `tab` while the focus is inside `root`, or nowhere and the tab is the focused one. */
function usePageKeys(root: React.RefObject<HTMLElement | null>, tab: string, on: boolean) {
  useEffect(() => {
    if (!on) {
      return
    }
    const onKey = (e: KeyboardEvent) => {
      const app = useApp.getState()
      const focused = focusedContent(app)
      const ours =
        e.target === document.body
          ? focused?.kind === 'browser' && focused.id === tab
          : e.target instanceof Node && root.current?.contains(e.target)
      // Another screen hides the tab, which stays mounted.
      const key = ours && app.screen === 'work' && !useSettings.getState().open ? pageKey(e) : null
      if (key) {
        e.preventDefault()
        // Not the interface zoom's too.
        e.stopImmediatePropagation()
        runPageKey(tab, key)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [root, tab, on])
}

/** Browser tab `tab` of the active project. */
export function BrowserTab({ tab }: { tab: Page }) {
  const { t } = useTranslation()
  const projectId = useApp((s) => s.activeProject ?? '')
  const addresses = useApp((s) => s.addresses[projectId] ?? NONE)
  // Checked again here, so nothing that skipped the guard (a stale or restored address) is ever loaded.
  const src = useApp((s) => {
    const url = shownAddress(s, projectId, tab.url, tab.target)
    return url && browsable(url)
  })
  const setPage = useApp((s) => s.setBrowserPage)
  const tabId = tab.id
  /** Shows `url` in this tab (its old title goes with the old page). */
  const pick = (url: string) => setPage(projectId, tabId, { url, title: null })
  const [refused, setRefused] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  useWebview(area, src, projectId, tabId)
  const root = useRef<HTMLDivElement>(null)
  usePageKeys(root, tabId, !!src)
  const zoom = usePages((p) => p.zoom[tabId])
  const link = usePages((p) => p.link[tabId])
  const finding = usePages((p) => p.finding[tabId])

  const icon =
    'grid h-6 w-6 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground disabled:opacity-40'

  /** Loads a typed address, or says why it can't. */
  function go(text: string) {
    const url = browsable(text)
    setRefused(!url)
    if (url) {
      pick(url)
    }
  }

  /** A toolbar button. */
  const tool = (label: string, Icon: typeof ArrowLeftIcon, onClick: () => void) => (
    <Tip label={label}>
      <button type="button" aria-label={label} disabled={!src} onClick={onClick} className={icon}>
        <Icon aria-hidden size={14} />
      </button>
    </Tip>
  )

  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        {tool(t('browser.back'), ArrowLeftIcon, () => movePage(tabId, 'back'))}
        {tool(t('browser.forward'), ArrowRightIcon, () => movePage(tabId, 'forward'))}
        {tool(t('browser.reload'), RotateCwIcon, () => runPageKey(tabId, 'reload'))}
        <AddressField key={src ?? ''} value={src ?? ''} onGo={go} />
        {zoom && (
          <button
            type="button"
            aria-label={t('browser.zoomReset')}
            onClick={() => zoomPage(tabId, 100)}
            className="flex flex-none items-center gap-1 rounded-md bg-default px-1.5 py-0.5 text-[12px] text-muted-foreground hover:text-foreground"
          >
            {t('settings.uiZoom.percent', { pct: zoom })}
            <XIcon aria-hidden size={11} />
          </button>
        )}
        <PageMenu tab={tabId} url={src} />
      </div>
      {finding && src && (
        <FindRow tab={tabId} url={src} asked={finding} onClose={() => closeFind(tabId)} />
      )}
      {refused && (
        <p className="border-b border-border px-3 py-1.5 text-[12.5px] text-muted-foreground">
          {t('browser.refused')}
        </p>
      )}
      {addresses.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-b border-border px-2 py-1.5">
          {addresses.map((a) => {
            const on = a.url === src
            return (
              <button
                key={a.url}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setRefused(false)
                  pick(a.url)
                }}
                className={cn(
                  'max-w-full truncate rounded-md border border-border px-2 py-0.5 font-mono text-[12px]',
                  on
                    ? 'bg-default text-foreground'
                    : 'text-muted-foreground hover:bg-default/60 hover:text-foreground'
                )}
              >
                {new URL(a.url).host}
                {a.source && <span className="text-faint">{DOT + a.source}</span>}
              </button>
            )
          })}
        </div>
      )}
      {/* The native webview is laid over this area; it stays empty in the DOM. */}
      <div ref={area} data-webview-area className="flex min-h-0 flex-1 flex-col">
        {!src && <Empty projectId={projectId} />}
      </div>
      {/* Always there, so the page doesn't move when the pointer meets a link. */}
      {src && (
        <p className="h-5 flex-none truncate border-t border-border px-2 font-mono text-[11px] leading-5 text-faint">
          {link}
        </p>
      )}
    </div>
  )
}

/** The address input; Enter shows it (or opens it outside). */
function AddressField({ value, onGo }: { value: string; onGo: (text: string) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState(value)
  return (
    <form
      className="min-w-0 flex-1"
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim()) {
          onGo(text)
        }
      }}
    >
      <input
        aria-label={t('browser.address')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className="w-full rounded-md border border-input bg-background px-2 py-0.5 font-mono text-[12.5px] text-foreground outline-none focus:border-attention"
      />
    </form>
  )
}

/** Nothing to show yet: start a saved command, or add one. */
function Empty({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const commands = useApp(useShallow((s) => (s.commands[projectId] ?? NONE).filter(runsAlone)))
  const runCommand = useApp((s) => s.runCommand)
  const button =
    'rounded-[7px] bg-primary px-3 py-1 text-[13px] font-semibold text-primary-foreground'

  /** One command runs at once; several open a menu of them. */
  const run = (list: SavedCommand[]) =>
    list.length === 1 ? (
      <button type="button" className={button} onClick={() => void runCommand(list[0].id)}>
        {t('browser.run')}
      </button>
    ) : (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={button}>
            {t('browser.run')}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {list.map((c) => (
            <DropdownMenuItem
              key={c.id}
              className="font-mono"
              onSelect={() => void runCommand(c.id)}
            >
              {commandName(c)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    )

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-[13.5px] text-foreground">{t('browser.emptyTitle')}</p>
      <p className="text-[12.5px] text-muted-foreground">{t('browser.emptyHint')}</p>
      {commands.length === 1 && (
        <p className="font-mono text-[12px] text-faint">{commands[0].command}</p>
      )}
      {commands.length > 0 ? (
        run(commands)
      ) : (
        <button type="button" className={button} onClick={() => openQuickDialog()}>
          {t('browser.addCommand')}
        </button>
      )}
    </div>
  )
}
