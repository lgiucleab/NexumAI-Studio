/**
 * A tab group's strip (Orca's tab bar): one pill per tab with its icon, name
 * and ×, a hover card when the name is cut off, and a menu (close, rename,
 * move to a split, split a terminal). Tabs drag to reorder, onto another
 * strip to move, or onto a group's edge to split; from the keyboard Space
 * picks one up, arrows move it and Space drops it. The + opens a new tab; the ▶ at the right
 * lists the quick commands.
 */
import {
  FileTextIcon,
  GitGraphIcon,
  GlobeIcon,
  LoaderCircleIcon,
  PlayIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
  XCircleIcon
} from 'lucide-react'
import { useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { PlusIcon, XIcon } from '../../components/icons'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { TabHoverCard } from '../../components/ui/tab-hover-card'
import { cn } from '../../lib/cn'
import { isMac } from '../../lib/platform'
import { commandName, findSession, panelTarget, shownAddress, useApp } from '../../stores/app'
import { tabKey, type Edge, type TabContent, type TabGroup } from '../../stores/layout'
import { useCreating } from '../../stores/creating'
import { useHooks } from '../../stores/hooks'
import { useSidebar } from '../../stores/sidebar'
import { QuickCommandsMenu } from '../quick/QuickCommandsMenu'
import { SessionTabItems } from './SessionTabItems'
import { dragContent, droppedContent, isPaneDrag } from './drag'

/** A tab's name, its icon, and what kind of thing it is (for the hover card). */
function useTabLabel(c: TabContent): { label: string; icon: ReactNode; kind: string } {
  const { t } = useTranslation()
  const session = useApp((s) => (c.kind === 'session' ? findSession(s, c.id) : undefined))
  const command = useApp((s) => {
    const saved =
      c.kind === 'command' &&
      Object.values(s.commands)
        .flat()
        .find((x) => x.id === c.id)
    return saved ? commandName(saved) : ''
  })
  const typed = useApp((s) =>
    c.kind === 'terminal'
      ? Object.values(s.terminalsByProject)
          .flat()
          .find((x) => x.id === c.id)?.name
      : undefined
  )
  const address = useApp((s) =>
    c.kind === 'browser' ? shownAddress(s, s.activeProject ?? '', c.url) : null
  )
  const setup = useHooks((s) => (c.kind === 'setup' ? s.setup[c.id]?.state : undefined))
  const making = useCreating((s) => (c.kind === 'creating' ? s.list[c.id] : undefined))
  const small = { width: 13, height: 13, 'aria-hidden': true, className: 'flex-none text-faint' }
  switch (c.kind) {
    case 'session':
      return {
        label: session?.title ?? '',
        icon: session ? <ClientBadge client={session.client} size={14} /> : null,
        kind: session ? t(`clients.${session.client}`) : ''
      }
    case 'draft':
      return { label: t('chat.newSession'), icon: null, kind: t('chat.newSession') }
    case 'creating':
      return {
        label: making?.request.title ?? '',
        icon: making?.error ? (
          <TriangleAlertIcon {...small} className="flex-none text-destructive" />
        ) : (
          <LoaderCircleIcon {...small} className="flex-none animate-spin text-primary" />
        ),
        kind: t(making?.error ? 'creating.stopped' : 'creating.working')
      }
    case 'terminal':
      return {
        label: typed ?? t('panes.terminal'),
        icon: <SquareTerminalIcon {...small} />,
        kind: t('panes.terminal')
      }
    case 'command':
      return { label: command, icon: <PlayIcon {...small} />, kind: t('panes.terminal') }
    case 'setup':
      // A spinner while setup runs, a red ✕ once it failed.
      return {
        label: t('hooks.setupTab'),
        icon:
          setup === 'running' ? (
            <LoaderCircleIcon {...small} className="flex-none animate-spin text-primary" />
          ) : setup === 'failed' ? (
            <XCircleIcon {...small} className="flex-none text-destructive" />
          ) : (
            <SquareTerminalIcon {...small} />
          ),
        kind: t('hooks.setupTab')
      }
    case 'browser': {
      let host = ''
      try {
        host = address ? new URL(address).host : ''
      } catch {
        // Not a URL yet: the tab's generic name stands.
      }
      return {
        label: c.title || host || t('changes.browser'),
        icon: <GlobeIcon {...small} />,
        kind: t('changes.browser')
      }
    }
    case 'graph':
      return { label: t('graph.title'), icon: <GitGraphIcon {...small} />, kind: t('graph.title') }
    case 'preview': {
      const name = c.path.split('/').pop() ?? c.path
      return {
        label: c.markdown ? t('changes.previewOf', { name }) : name,
        icon: <FileTextIcon {...small} />,
        kind: t('tabs.file')
      }
    }
  }
}

/** Where a drop on the strip lands: before the first tab whose middle is right of the pointer. */
function dropIndex(e: DragEvent<HTMLElement>): number {
  const tabs = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
  return tabs.filter((el) => {
    const r = el.getBoundingClientRect()
    return r.left + r.width / 2 <= e.clientX
  }).length
}

/** Props: the group, whether it has the focus, and whether its strip is the window's top bar. */
type Props = { group: TabGroup; focused: boolean; top: boolean }

/** The strip. */
export function TabStrip({ group, focused, top }: Props) {
  const { t } = useTranslation()
  const moveTab = useApp((s) => s.moveTab)
  const collapsed = useSidebar((s) => s.collapsed)
  const panelHidden = useApp((s) => !s.rightPanel)
  // The tab picked up from the keyboard, and where it started.
  const [lifted, setLifted] = useState<{ key: string; from: number } | null>(null)

  return (
    <div
      // As the window's top bar it drags the window and leaves room for the fixed buttons.
      data-tauri-drag-region={top || undefined}
      className={cn(
        'flex flex-none items-center gap-0.5 border-b border-border px-1.5',
        top ? 'h-app-header' : 'h-9',
        top && collapsed && (isMac ? 'pl-[120px]' : 'pl-[48px]'),
        top && panelHidden && 'pr-[calc(var(--wc)+3rem)]'
      )}
    >
      <div
        role="tablist"
        aria-label={t('tabs.strip')}
        data-tauri-drag-region={top || undefined}
        onDragOver={(e) => {
          if (isPaneDrag(e)) {
            e.preventDefault()
          }
        }}
        onDrop={(e) => {
          const content = droppedContent(e)
          if (!content) {
            return
          }
          e.preventDefault()
          let index = dropIndex(e)
          // Moving right along its own strip, the tab's old place no longer counts.
          const from = group.tabs.findIndex((x) => tabKey(x) === tabKey(content))
          if (from !== -1 && from < index) {
            index -= 1
          }
          moveTab(content, group.id, index)
        }}
        className="flex min-w-0 flex-1 items-center gap-0.5 self-stretch overflow-x-auto whitespace-nowrap"
      >
        {group.tabs.map((c, i) => (
          <Tab
            key={tabKey(c)}
            content={c}
            group={group}
            index={i}
            active={group.active === tabKey(c)}
            focused={focused}
            lifted={lifted?.key === tabKey(c)}
            onLift={(on) => setLifted(on ? { key: tabKey(c), from: i } : null)}
            liftedFrom={lifted?.from ?? i}
          />
        ))}
        <NewTab />
        {lifted && (
          <span role="status" className="sr-only">
            {t('tabs.lifted')}
          </span>
        )}
      </div>
      <QuickCommandsMenu />
    </div>
  )
}

/** Props for one tab. */
type TabProps = {
  content: TabContent
  group: TabGroup
  index: number
  active: boolean
  focused: boolean
  lifted: boolean
  liftedFrom: number
  onLift(on: boolean): void
}

/** One tab pill. */
function Tab({ content, group, index, active, focused, lifted, liftedFrom, onLift }: TabProps) {
  const { t } = useTranslation()
  const { label, icon, kind } = useTabLabel(content)
  const key = tabKey(content)
  const app = useApp.getState
  const [renaming, setRenaming] = useState(false)

  /** Keyboard: Space lifts or drops, arrows move a lifted tab (else the focus), Escape puts it back. */
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (renaming) {
      return
    }
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (e.key === ' ') {
      e.preventDefault()
      onLift(!lifted)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      app().activateTab(key)
    } else if (e.key === 'Escape' && lifted) {
      app().moveTab(content, group.id, liftedFrom)
      onLift(false)
    } else if (step && lifted) {
      e.preventDefault()
      app().moveTab(content, group.id, Math.max(0, Math.min(group.tabs.length - 1, index + step)))
    } else if (step) {
      e.preventDefault()
      const tabs = e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')
      tabs?.[index + step]?.focus()
    }
  }

  /** Moves this tab to a new group on `edge`. */
  const split = (edge: Edge) => app().splitTab(content, group.id, edge)
  /** A new shell in a group on `edge` of this one. */
  const splitTerminal = (edge: Edge) => {
    const s = app()
    if (s.activeProject) {
      void s.openTerminal(s.activeProject, panelTarget(s) ?? undefined, { group: group.id, edge })
    }
  }
  const alone = group.tabs.length === 1
  const several = useApp(
    (s) => Object.keys(s.layouts[s.activeProject ?? '']?.groups ?? {}).length > 1
  )

  return (
    <ContextMenu>
      <TabHoverCard title={label} program={{ icon, name: kind }}>
        <ContextMenuTrigger asChild>
          <div
            role="tab"
            aria-selected={active}
            aria-grabbed={lifted || undefined}
            data-focused={(active && focused) || undefined}
            tabIndex={active ? 0 : -1}
            draggable={!renaming}
            onDragStart={(e) => dragContent(e, content)}
            onClick={() => app().activateTab(key)}
            onKeyDown={onKeyDown}
            // A middle press would start the browser's autoscroll; its click closes the tab.
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => e.button === 1 && app().closeTab(key)}
            className={cn(
              'group relative flex h-[26px] max-w-[180px] flex-none cursor-default items-center gap-1.5 rounded-md pr-1 pl-2 text-[13px]',
              active
                ? focused
                  ? 'bg-default text-foreground'
                  : 'bg-default/60 text-muted-foreground'
                : 'text-faint hover:bg-default/60 hover:text-foreground',
              lifted && 'ring-1 ring-theme-accent',
              // The focused group's shown tab: Orca's accent bar under it.
              active &&
                focused &&
                'after:absolute after:inset-x-2 after:-bottom-[5px] after:h-0.5 after:rounded-full after:bg-theme-accent'
            )}
          >
            {icon}
            {renaming && content.kind === 'session' ? (
              <input
                autoFocus
                defaultValue={label}
                aria-label={t('tabs.rename')}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  const title = e.currentTarget.value.trim()
                  if (e.key === 'Enter') {
                    if (title) {
                      void app().updateSession(content.id, { title })
                    }
                    setRenaming(false)
                  } else if (e.key === 'Escape') {
                    setRenaming(false)
                  }
                }}
                onBlur={() => setRenaming(false)}
                className="w-28 bg-transparent outline-none"
              />
            ) : (
              <span className="tab-label min-w-0 truncate">{label}</span>
            )}
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('changes.closeTab', { name: label })}
              onClick={(e) => {
                e.stopPropagation()
                app().closeTab(key)
              }}
              className={cn(
                'grid h-4 w-4 flex-none place-items-center rounded text-faint hover:bg-default hover:text-foreground',
                !active && 'opacity-0 group-hover:opacity-100'
              )}
            >
              <XIcon aria-hidden width={11} height={11} />
            </button>
          </div>
        </ContextMenuTrigger>
      </TabHoverCard>
      <ContextMenuContent className="w-68">
        <ContextMenuItem onSelect={() => app().closeTab(key)}>{t('tabs.close')}</ContextMenuItem>
        <ContextMenuItem disabled={alone} onSelect={() => app().closeOtherTabs(key)}>
          {t('tabs.closeOthers')}
        </ContextMenuItem>
        {content.kind === 'session' && (
          <>
            <ContextMenuItem onSelect={() => setRenaming(true)}>{t('tabs.rename')}</ContextMenuItem>
            <SessionTabItems id={content.id} view={content.view} />
          </>
        )}
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger disabled={alone}>{t('tabs.moveToSplit')}</ContextMenuSubTrigger>
          <ContextMenuSubContent>
            <ContextMenuItem onSelect={() => split('right')}>{t('tabs.right')}</ContextMenuItem>
            <ContextMenuItem onSelect={() => split('left')}>{t('tabs.left')}</ContextMenuItem>
            <ContextMenuItem onSelect={() => split('down')}>{t('tabs.down')}</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
        {content.kind === 'terminal' && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => splitTerminal('right')}>
              {t('tabs.splitTerminalRight')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => splitTerminal('down')}>
              {t('tabs.splitTerminalDown')}
            </ContextMenuItem>
          </>
        )}
        {several && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onSelect={() => app().closeGroup(group.id)}>
              {t('tabs.closeSplit')}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The + menu: a new chat, shell or browser tab in this group (focused by the press). */
function NewTab() {
  const { t } = useTranslation()
  const app = useApp.getState
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('tabs.new')}
        className="grid h-6 w-6 flex-none place-items-center rounded-md text-faint hover:bg-default/60 hover:text-foreground"
      >
        <PlusIcon aria-hidden width={13} height={13} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem
          onSelect={() => {
            const p = app().activeProject
            if (p) {
              void app().open({ kind: 'draft', projectId: p })
            }
          }}
        >
          {t('tabs.newChat')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => app().openPanelItem('terminal')}>
          {t('panes.terminal')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => app().openBrowser()}>
          {t('changes.browser')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
