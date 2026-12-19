/**
 * The right panel beside the pane grid, resizable by its left edge, laid out
 * as Orca's right sidebar (spec 4.1): an activity bar of the tools (Changes,
 * Browser, Files, Terminal, Agent, Side chat, Background tasks) where a click
 * shows that tool's tab (opening one if none is open) and a Ctrl/⌘-click opens
 * another; a slim row of tabs while more than one is open (browser pages, file
 * previews, terminals, kept per project); the active tab below (the tool list
 * when the last tab was closed); the item shortcuts; and the button that
 * shows or hides the panel.
 */
import {
  ActivityIcon,
  BotIcon,
  EllipsisIcon,
  FileDiffIcon,
  FileIcon,
  FolderIcon,
  GlobeIcon,
  LayoutListIcon,
  MessagesSquareIcon,
  PanelRightIcon,
  XIcon,
  type LucideIcon
} from 'lucide-react'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type RefObject
} from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { TerminalIcon } from '../../components/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { isMac, modHeld, modLabel } from '../../lib/platform'
import { activeTab, panelTarget, shownAddress, tabsOf, targetKey, useApp } from '../../stores/app'
import { clampWidth, MIN_WIDTH, usePanel } from '../../stores/panel'
import type { ItemKind, PanelTab } from '../../stores/tabs'
import { BrowserTab } from '../browser/BrowserTab'
import { browsable } from '../browser/urls'
import { fitTools } from './activity-bar-overflow'
import { useTargetCounts } from './counts'
import { AgentTab } from './AgentTab'
import { ChangesTab } from './ChangesTab'
import { FilePreview } from './FilePreview'
import { FilesTab } from './FilesTab'
import { PanelTerminal } from './PanelTerminal'
import { SideChatTab, sideChatShortcut } from './SideChatTab'
import { TasksBadge, TasksTab } from '../tasks/TasksTab'
import { InsertionBar, TabDragArea, useTabDrag } from './TabDrag'
import { TabHoverCard } from '../../components/ui/tab-hover-card'

type Tab = ItemKind

/** How Shift is written before a shortcut's key on this OS (keyboard glyphs, not language). */
const SHIFT = isMac ? '⇧' : 'Shift+'

/** Each item's key and whether it takes Shift; Agent and Background tasks have no shortcut. */
const KEYS: Partial<Record<Tab, { key: string; shift: boolean }>> = {
  changes: { key: 'd', shift: true },
  browser: { key: 'b', shift: true },
  files: { key: 'f', shift: true },
  terminal: { key: 'j', shift: false },
  sidechat: { key: ';', shift: false }
}

/** A shortcut as written on this OS: ⇧⌘D on macOS, Ctrl+Shift+D elsewhere. */
function shortcutLabel(tab: Tab): string | null {
  const k = KEYS[tab]
  if (!k) {
    return null
  }
  const key = k.key.toUpperCase()
  if (!k.shift) {
    return modLabel + key
  }
  return isMac ? SHIFT + modLabel + key : modLabel + SHIFT + key
}

/** Signs before the line counts: punctuation, not translatable strings. */
const PLUS = '+'
const MINUS = '−'

/** How long the closing slide lasts before the content leaves (the 250ms transition, plus slack). */
const SLIDE_MS = 300

/** Each tab kind's icon. */
const ICONS: Record<PanelTab['kind'], LucideIcon | typeof TerminalIcon> = {
  changes: FileDiffIcon,
  browser: GlobeIcon,
  files: FolderIcon,
  terminal: TerminalIcon,
  agent: BotIcon,
  sidechat: MessagesSquareIcon,
  tasks: ActivityIcon,
  preview: FileIcon,
  menu: LayoutListIcon
}

/** The tools, top to bottom in the menu tab and left to right in the activity bar; `BELOW`
 * follows them below a divider in the menu tab. */
const ITEMS: Tab[] = ['changes', 'browser', 'files', 'terminal', 'agent']

/** The tools after the divider. */
const BELOW: Tab[] = ['sidechat', 'tasks']

/** How far an arrow key moves the panel's edge. */
const KEY_STEP = 16

/** Re-renders on window resizes (the width's upper bound is half the window). */
function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/** The window's width now, kept current. */
function useWindowWidth(): number {
  return useSyncExternalStore(subscribeResize, () => window.innerWidth)
}

/**
 * The 6px handle on the panel's left edge: drag it, double-click it for the
 * default width, or focus it and use ← / → (it is a `separator`).
 */
function ResizeHandle({ width, max }: { width: number; max: number }) {
  const { t } = useTranslation()
  const { setWidth, reset, setResizing, resizing } = usePanel()

  /** Follows the pointer on the window until the button is released. */
  function start(e: ReactMouseEvent) {
    if (e.button !== 0) {
      return
    }
    e.preventDefault()
    const [x0, w0] = [e.clientX, width]
    setResizing(true)
    // The edge is on the left: moving left widens the panel.
    const move = (m: MouseEvent) => setWidth(clampWidth(w0 + x0 - m.clientX, window.innerWidth))
    const up = () => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      setResizing(false)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  /** ← widens, → narrows. */
  function step(e: ReactKeyboardEvent) {
    const d = e.key === 'ArrowLeft' ? KEY_STEP : e.key === 'ArrowRight' ? -KEY_STEP : 0
    if (!d) {
      return
    }
    e.preventDefault()
    setWidth(clampWidth(width + d, window.innerWidth))
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('changes.resizePanel')}
      aria-valuenow={width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={max}
      tabIndex={0}
      onMouseDown={start}
      onDoubleClick={reset}
      onKeyDown={step}
      className="group absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize outline-none"
    >
      {/* The hairline over the panel's border: shown on hover, while dragging, and on keyboard focus. */}
      <div
        className={cn(
          'h-full w-px bg-transparent group-hover:bg-muted-foreground/60 group-focus-visible:bg-attention',
          resizing && 'bg-muted-foreground/60'
        )}
      />
    </div>
  )
}

/** The panel at its chosen width; nothing while it is closed or no project is open. */
export function RightPanel() {
  const { t } = useTranslation()
  const open = useApp((s) => s.rightPanel && s.activeProject !== null)
  const tab = useApp(activeTab)
  const openItem = useApp((s) => s.openPanelItem)
  const target = useApp(useShallow(panelTarget))
  const counts = useTargetCounts(target)
  const max = clampWidth(Infinity, useWindowWidth())
  const width = Math.min(
    usePanel((s) => s.width),
    max
  )
  const resizing = usePanel((s) => s.resizing)
  usePanelShortcuts()
  // The content stays while the panel slides shut, then leaves (so no hidden terminal runs).
  const [shown, setShown] = useState(open)
  if (open && !shown) {
    setShown(true)
  }
  useEffect(() => {
    if (open) {
      return
    }
    const id = setTimeout(() => setShown(false), SLIDE_MS)
    return () => clearTimeout(id)
  }, [open])

  return (
    // Opens and shuts at once, like the left sidebar and Claude's app: a width animation
    // reflows every frame and stutters in Windows' web view.
    <aside
      inert={!open}
      style={{ width: open ? width : 0 }}
      className={cn(
        // On the shell frame, as Orca's right sidebar; the left border is the card's seam.
        'relative flex-none overflow-hidden border-l border-border bg-shell-frame',
        !open && 'border-l-0',
        resizing && 'transition-none'
      )}
    >
      {open && <ResizeHandle width={width} max={max} />}
      {shown && (
        <div data-panel-content className="flex h-full flex-col" style={{ width }}>
          <ActivityBar />
          <TabRow />
          {tab.kind === 'menu' ? (
            // Centred in the panel, at a readable width.
            <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto p-3">
              <nav
                aria-label={t('changes.items')}
                className="flex w-full max-w-[280px] flex-col gap-px"
              >
                {[...ITEMS, ...BELOW].map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => openItem(k)}
                    className={cn(
                      'flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13.5px] text-muted-foreground hover:bg-default/60 hover:text-foreground',
                      // The divider above Side chat, as in the + card.
                      k === 'sidechat' && 'mt-1 border-t border-border pt-2'
                    )}
                  >
                    <ItemRow kind={k} counts={counts} size={14} />
                  </button>
                ))}
              </nav>
            </div>
          ) : tab.kind === 'preview' ? (
            // Keyed, so another file starts from "loading" instead of the last one's text.
            <FilePreview
              key={`${targetKey(tab.target)}:${tab.path}:${!!tab.markdown}`}
              target={tab.target}
              path={tab.path}
              markdownPreview={tab.markdown}
            />
          ) : tab.kind === 'agent' ? (
            <AgentTab />
          ) : tab.kind === 'changes' ? (
            <ChangesTab />
          ) : tab.kind === 'browser' ? (
            // Not keyed: the one native webview stays and loads the tab it is given.
            <BrowserTab tab={tab} />
          ) : tab.kind === 'terminal' ? (
            <PanelTerminal key={tab.id} tabId={tab.id} />
          ) : tab.kind === 'sidechat' ? (
            <SideChatTab />
          ) : tab.kind === 'tasks' ? (
            <TasksTab />
          ) : (
            <FilesTab />
          )}
        </div>
      )}
    </aside>
  )
}

/** One menu item's insides: its icon, name, extra info (Changes' line counts, the
 * Background tasks badge) and shortcut. */
function ItemRow({
  kind,
  counts,
  size
}: {
  kind: Tab
  counts: ReturnType<typeof useTargetCounts>
  size: number
}) {
  const { t } = useTranslation()
  const Icon = ICONS[kind]
  const shortcut = shortcutLabel(kind)
  return (
    <>
      <Icon aria-hidden width={size} height={size} className="flex-none" />
      <span>{t(`changes.${kind}`)}</span>
      {kind === 'changes' && counts && counts.added + counts.removed > 0 && (
        <span className="font-mono text-[0.9em]">
          <span className="text-green">{PLUS + counts.added}</span>{' '}
          <span className="text-red">{MINUS + counts.removed}</span>
        </span>
      )}
      {kind === 'tasks' && <TasksBadge />}
      {shortcut && (
        <span className="ml-auto pl-4 font-mono text-[0.85em] text-faint">{shortcut}</span>
      )}
    </>
  )
}

/** A tab's label: a file's name, a page's title (else its host and port), or the item's name. */
function useLabel(tab: PanelTab): { label: string; full: string } {
  const { t } = useTranslation()
  const host = useApp((s) => {
    if (tab.kind !== 'browser') {
      return null
    }
    const url = shownAddress(s, s.activeProject ?? '', tab.url)
    const ok = url && browsable(url)
    return ok ? new URL(ok).host : null
  })
  if (tab.kind === 'preview') {
    const name = tab.path.split('/').pop() ?? tab.path
    return tab.markdown
      ? {
          label: t('changes.previewOf', { name }),
          full: t('changes.previewOf', { name: tab.path })
        }
      : { label: name, full: tab.path }
  }
  if (tab.kind === 'menu') {
    return { label: t('changes.newTab'), full: t('changes.newTab') }
  }
  const label = (tab.kind === 'browser' && (tab.title || host)) || t(`changes.${tab.kind}`)
  return { label, full: label }
}

/** A tab's icon and name, as the drag chip shows it. */
function TabChip({ tab }: { tab: PanelTab }) {
  const { label } = useLabel(tab)
  const Icon = ICONS[tab.kind]
  return (
    <>
      <Icon aria-hidden width={12} height={12} className="flex-none text-faint" />
      <span className="truncate">{label}</span>
    </>
  )
}

/**
 * One tab: click or Enter shows it, × or a middle click closes it (× shows on the active one and
 * on hover). Dragging it, or Space and the arrow keys, moves it.
 */
function TabButton({ tab, active }: { tab: PanelTab; active: boolean }) {
  const { t } = useTranslation()
  const { label, full } = useLabel(tab)
  const Icon = ICONS[tab.kind]
  const { selectPanelTab, closePanelTab } = useApp.getState()
  const drag = useTabDrag(tab, label)
  return (
    <TabHoverCard
      title={label}
      description={full === label ? undefined : full}
      program={{
        icon: <Icon width={14} height={14} />,
        name: t(`changes.${tab.kind}`)
      }}
    >
      <div
        {...drag.handle}
        onTouchStart={drag.listeners.onTouchStart}
        // After the drag attributes: a tab keeps its role and the strip's single tab stop, and
        // aria-selected (not aria-pressed) says which one shows.
        role="tab"
        aria-pressed={undefined}
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        onClick={() => selectPanelTab(tab.id)}
        onKeyDown={(e) => {
          // Space lifts the tab for a keyboard drag; Enter shows it.
          drag.listeners.onKeyDown?.(e)
          if (e.key === 'Enter') {
            e.preventDefault()
            selectPanelTab(tab.id)
          }
        }}
        // A middle press would start the browser's autoscroll; its click closes the tab.
        onMouseDown={(e) => {
          if (e.button === 1) {
            e.preventDefault()
          }
          drag.listeners.onMouseDown?.(e)
        }}
        onAuxClick={(e) => e.button === 1 && closePanelTab(tab.id)}
        className={cn(
          'group relative flex h-7 max-w-[160px] flex-none cursor-default items-center gap-1.5 rounded-[7px] pr-1 pl-2 text-[13px]',
          active
            ? 'bg-default text-foreground'
            : 'text-muted-foreground hover:bg-default/60 hover:text-foreground',
          drag.dragging && 'opacity-45'
        )}
      >
        <InsertionBar side={drag.side} />
        <Icon aria-hidden width={13} height={13} className="flex-none text-faint" />
        <span className="tab-label min-w-0 truncate">{label}</span>
        {tab.kind === 'tasks' && <TasksBadge />}
        <button
          type="button"
          aria-label={t('changes.closeTab', { name: label })}
          onClick={(e) => {
            e.stopPropagation()
            closePanelTab(tab.id)
          }}
          className={cn(
            'grid h-4 w-4 flex-none place-items-center rounded text-faint hover:bg-default hover:text-foreground focus-visible:opacity-100',
            !active && 'opacity-0 group-hover:opacity-100'
          )}
        >
          <XIcon aria-hidden size={11} />
        </button>
      </div>
    </TabHoverCard>
  )
}

/** Shows a tool's tab (opening one if none is open), or with Ctrl/⌘ held opens another. */
function pickTool(k: Tab, e: { metaKey: boolean; ctrlKey: boolean }) {
  const { showPanelItem, openPanelItem } = useApp.getState()
  if (isMac ? e.metaKey : e.ctrlKey) {
    openPanelItem(k)
  } else {
    showPanelItem(k)
  }
}

/** The width of `el` in px, kept current as it resizes (0 until it is laid out). */
function useWidth(el: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = el.current
    if (!node) {
      return
    }
    const read = () => setWidth(node.clientWidth)
    read()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    observer?.observe(node)
    return () => observer?.disconnect()
  }, [el])
  return width
}

/**
 * Orca's top activity bar: one 36 px button per tool, the shown tool's marked; tools that don't
 * fit beside the panel button go under More (the shown one always stays). A click shows that
 * tool's tab (opening one if none is open); a Ctrl/⌘-click opens another. (A title, not a Tip:
 * a tooltip over the Browser's webview would hide the page.)
 */
function ActivityBar() {
  const { t } = useTranslation()
  const shown = useApp((s) => activeTab(s).kind)
  const counts = useTargetCounts(useApp(useShallow(panelTarget)))
  const another = t('changes.openAnother', { key: modLabel })
  const strip = useRef<HTMLDivElement>(null)
  const { visible, overflow } = fitTools([...ITEMS, ...BELOW], useWidth(strip), shown)
  return (
    // As tall as the chat header; the right end leaves room for the fixed panel button.
    <div
      role="toolbar"
      aria-label={t('changes.tools')}
      className="flex h-app-header flex-none items-center border-b border-border pr-[calc(var(--wc)+2.75rem)] pl-1"
    >
      <div ref={strip} data-tool-strip="" className="flex min-w-0 flex-1 items-center">
        {visible.map((k) => {
          const Icon = ICONS[k]
          const label = t(`changes.${k}`)
          const shortcut = shortcutLabel(k)
          const active = k === shown
          return (
            <button
              key={k}
              type="button"
              aria-label={label}
              aria-current={active ? 'page' : undefined}
              title={[shortcut ? `${label} (${shortcut})` : label, another].join('\n')}
              onClick={(e) => pickTool(k, e)}
              className={cn(
                'group relative grid h-app-header w-9 flex-none place-items-center outline-none',
                active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {/* The hit area keeps the strip's full size; the pill inside it marks the shown tool. */}
              <span
                className={cn(
                  'grid size-7 place-items-center rounded-md group-focus-visible:ring-1 group-focus-visible:ring-ring',
                  active ? 'bg-default' : 'group-hover:bg-default/60'
                )}
              >
                <Icon aria-hidden width={14} height={14} />
              </span>
              {k === 'changes' && counts && counts.added + counts.removed > 0 && (
                <span className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-muted-foreground" />
              )}
              {k === 'tasks' && (
                <span className="absolute top-0.5 right-0 scale-75">
                  <TasksBadge />
                </span>
              )}
            </button>
          )
        })}
        {overflow.length > 0 && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('changes.moreTools')}
                title={t('changes.moreTools')}
                className="grid h-app-header w-8 flex-none place-items-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
              >
                <EllipsisIcon aria-hidden width={14} height={14} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              {overflow.map((k) => {
                const Icon = ICONS[k]
                return (
                  <DropdownMenuItem key={k} onClick={(e) => pickTool(k, e)}>
                    <Icon aria-hidden width={14} height={14} />
                    {t(`changes.${k}`)}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  )
}

/** The active project's tabs while more than one is open, scrolling sideways when they overflow. */
function TabRow() {
  const { t } = useTranslation()
  const { tabs, active } = useApp((s) => tabsOf(s, s.activeProject))
  const strip = useRef<HTMLDivElement>(null)
  // The shown tab stays in view when the strip overflows (a new one is added at the end).
  useEffect(() => {
    strip.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active, tabs.length])
  if (tabs.length < 2) {
    return null
  }
  return (
    <div className="flex h-8 flex-none items-center border-b border-border px-1.5">
      <div
        ref={strip}
        role="tablist"
        aria-label={t('changes.tabs')}
        className="flex min-w-0 items-center gap-px overflow-x-auto [scrollbar-width:none]"
      >
        <TabDragArea tabs={tabs} chip={(tab) => <TabChip tab={tab} />}>
          {tabs.map((tab) => (
            <TabButton key={tab.id} tab={tab} active={tab.id === active} />
          ))}
        </TabDragArea>
      </div>
    </div>
  )
}

/**
 * The item shortcuts (⇧⌘D, ⇧⌘B, ⇧⌘F, ⌘J, ⌘;; Ctrl on Windows and Linux): open
 * the panel on a tab of that item (an open one, else a new one), or close it
 * when that item's tab is already shown (⌘; moves focus instead).
 */
function usePanelShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!modHeld(e) || e.altKey) {
        return
      }
      // A punctuation key takes Shift on some layouts (";" on Spanish ones), so Shift is
      // only checked for letters.
      const tab = (Object.keys(KEYS) as Tab[]).find(
        (k) =>
          KEYS[k]!.key === e.key.toLowerCase() &&
          (KEYS[k]!.shift === e.shiftKey || !/[a-z]/.test(KEYS[k]!.key))
      )
      if (!tab || useApp.getState().activeProject === null) {
        return
      }
      // Ctrl+J is a terminal's own key outside macOS; ⌘J never reaches a shell.
      if (!isMac && (e.target as Element | null)?.closest?.('.xterm')) {
        return
      }
      e.preventDefault()
      if (tab === 'sidechat') {
        sideChatShortcut()
      } else {
        useApp.getState().panelShortcut(tab)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}

/** Shows or hides the right panel; sits right after the Chat/Terminal switch. */
export function PanelToggle() {
  const { t } = useTranslation()
  const open = useApp((s) => s.rightPanel)
  const toggle = useApp((s) => s.toggleRightPanel)
  const hasProject = useApp((s) => s.activeProject !== null)
  if (!hasProject) {
    return null
  }
  // The mirror of the sidebar's button (SidebarToggle): same box, same icon family.
  return (
    <Tip label={t('changes.togglePanel')}>
      <button
        type="button"
        aria-label={t('changes.togglePanel')}
        aria-pressed={open}
        onClick={toggle}
        className={cn(
          'grid h-7 w-7 flex-none place-items-center rounded-md hover:bg-default hover:text-foreground max-sm:hidden',
          open ? 'text-foreground' : 'text-muted-foreground'
        )}
      >
        <PanelRightIcon aria-hidden size={16} />
      </button>
    </Tip>
  )
}
