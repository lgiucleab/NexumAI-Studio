/**
 * A Browser tab of the main area: any web page, in the tab's own native view
 * that Nexum lays over its content area (`pages.ts`, `src-tauri/src/browser/`),
 * with its downloads and a toolbar (back, forward, reload, the address, the page menu), find on
 * page, Design Mode, the address of the link under the pointer, a chip per local address the project's terminals printed, and,
 * while there is nothing to show, a Run button for its saved commands.
 */
import { ArrowLeftIcon, ArrowRightIcon, PencilIcon, RotateCwIcon, XIcon } from 'lucide-react'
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
import type { TabContent } from '../../stores/layout'
import { useSettings } from '../../stores/settings'
import { openQuickDialog } from '../quick/dialog'
import { DesignRow } from './design/DesignRow'
import { DrawPage } from './design/DrawPage'
import { NoteEditor } from './design/NoteEditor'
import { change, finish, useDesignOf } from './design/store'
import { DownloadRows } from './DownloadRows'
import { LoginKey, LoginRow } from './logins/LoginRow'
import { SaveLogin } from './logins/SaveLogin'
import { FindRow } from './FindRow'
import { pageKey } from '../../lib/keyboard/shortcuts'
import { PageMenu } from './PageMenu'
import { closeFind, movePage, resizePage, runPageKey, zoomPage } from './pages'
import { usePages } from './pageState'
import { SizeRow } from './SizeRow'
import { DEFAULT_PROFILE } from './profiles'
import { DEVICE_NAMES } from './sizes'
import { browsable } from './urls'
import { useWebview } from './useWebview'

/** Between a chip's address and the command that printed it: punctuation, not a string. */
const DOT = ' · '
const NONE: never[] = []

/** A browser tab. */
type Page = Extract<TabContent, { kind: 'browser' }>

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
  const profile = tab.profile ?? DEFAULT_PROFILE
  /** Shows `url` in this tab (its old title goes with the old page). */
  const pick = (url: string) => setPage(projectId, tabId, { url, title: null })
  const [refused, setRefused] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const design = useDesignOf(tabId)
  const designing = design.on && !!src
  const drawing = designing && design.mode === 'draw'
  // Draw shows a picture in the page's place.
  useWebview(area, drawing ? null : src, projectId, tabId, profile)
  const root = useRef<HTMLDivElement>(null)
  usePageKeys(root, tabId, !!src)
  const zoom = usePages((p) => p.zoom[tabId])
  const link = usePages((p) => p.link[tabId])
  const finding = usePages((p) => p.finding[tabId])
  const size = usePages((p) => p.size[tabId])
  const [sizing, setSizing] = useState(false)
  /** The site whose saved logins are open: another one starts with them closed. */
  const [keys, setKeys] = useState<string | null>(null)
  const site = src && new URL(src).origin
  const picking = !!src && keys === site
  const name = size?.device
    ? DEVICE_NAMES[size.device]
    : t(size?.id === 'laptop' ? 'browser.size.laptop' : 'browser.size.custom')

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

  /** What the page is set to, with a click to undo it. */
  const chip = (label: string, text: string, onClick: () => void) => (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex flex-none items-center gap-1 rounded-md bg-default px-1.5 py-0.5 text-[12px] text-muted-foreground hover:text-foreground"
    >
      {text}
      <XIcon aria-hidden size={11} />
    </button>
  )

  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
        {tool(t('browser.back'), ArrowLeftIcon, () => movePage(tabId, 'back'))}
        {tool(t('browser.forward'), ArrowRightIcon, () => movePage(tabId, 'forward'))}
        {tool(t('browser.reload'), RotateCwIcon, () => runPageKey(tabId, 'reload'))}
        <AddressField key={src ?? ''} value={src ?? ''} onGo={go} />
        {src && (
          <LoginKey
            url={src}
            profile={profile}
            on={picking}
            onToggle={() => setKeys(picking ? null : site)}
          />
        )}
        {size &&
          chip(
            t('browser.size.clear'),
            t('browser.size.label', { name, width: size.width, height: size.height }),
            () => resizePage(tabId, null)
          )}
        {zoom &&
          chip(t('browser.zoomReset'), t('settings.uiZoom.percent', { pct: zoom }), () =>
            zoomPage(tabId, 100)
          )}
        <button
          type="button"
          aria-pressed={designing}
          disabled={!src}
          onClick={() => (designing ? finish(tabId) : change(tabId, { on: true }))}
          className={cn(
            'flex h-6 flex-none items-center gap-1 rounded-md px-1.5 text-[12.5px] text-muted-foreground hover:bg-default hover:text-foreground disabled:opacity-40',
            designing && 'bg-default text-foreground'
          )}
        >
          <PencilIcon aria-hidden size={13} />
          {t('browser.design.title')}
        </button>
        <PageMenu
          tab={tabId}
          url={src}
          profile={tab.profile}
          onProfile={(profile) => setPage(projectId, tabId, { profile })}
          onCustomSize={() => setSizing(true)}
        />
      </div>
      {sizing && (
        <SizeRow
          size={size}
          onDone={(s) => {
            setSizing(false)
            if (s) {
              resizePage(tabId, s)
            }
          }}
        />
      )}
      {finding && src && (
        <FindRow tab={tabId} url={src} asked={finding} onClose={() => closeFind(tabId)} />
      )}
      {picking && <LoginRow tab={tabId} url={src} profile={profile} onDone={() => setKeys(null)} />}
      <SaveLogin tab={tabId} />
      {designing && <DesignRow tab={tabId} />}
      <DownloadRows tab={tabId} />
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
      <div
        ref={area}
        data-webview-area
        className={cn('flex min-h-0 flex-1 flex-col', size && 'bg-muted')}
      >
        {!src && <Empty projectId={projectId} />}
        {drawing && <DrawPage tab={tabId} />}
      </div>
      {designing && <NoteEditor tab={tabId} />}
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
