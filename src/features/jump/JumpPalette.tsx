/**
 * The Jump palette (Phase 3 item 2, Orca's "Search everything", ⌘K / Ctrl-K): recent chats and
 * terminals by last focus (order fixed while open, ⌘1…), recent projects, and with text typed
 * chats, projects, actions and settings, and a Create row for a new worktree chat. Enter never
 * picks the Create row unless the keys or the pointer moved onto it, as in Orca.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { JUMP_EVENT } from '../appmenu/actions'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CommandDialog, CommandInput, CommandList } from '../../components/ui/command'
import { pressed } from '../../lib/keyboard/shortcuts'
import { modHeld } from '../../lib/platform'
import { focusedContent, useApp } from '../../stores/app'
import { FilterChips, FilterMenu } from './JumpFilter'
import { JumpRow } from './JumpRows'
import { layout, recentOrder, type Item, type Row, type Section } from './model'
import { contentKey, loadRecents, trackRecents } from './recents'
import { activate, collectItems, createWorktreeChat } from './sources'

/** Keys that move the selection (cmdk's, with its vim keys). */
const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

/** A footer hint: its key and what it does. */
export function Hint({ k, label }: { k: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-[3px] whitespace-nowrap">
      <span className="inline-flex h-[17px] min-w-4 items-center justify-center rounded-[4px] border border-border/60 bg-muted/35 px-[3.5px] text-[11px] leading-none font-medium text-foreground/85">
        {k}
      </span>
      {label}
    </span>
  )
}

/** The open palette; mounted only while open, so it reads the store only then. */
function OpenPalette({ close }: { close: () => void }) {
  const { t } = useTranslation()
  const state = useApp()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string[]>([])
  const [expand, setExpand] = useState<Partial<Record<Section, number>>>({})
  const [menu, setMenu] = useState(false)
  const [value, setValue] = useState('')
  // The query for which the keys or the pointer moved onto the Create row.
  const [armed, setArmed] = useState<string | null>(null)
  const moved = useRef(false)
  const [recents] = useState(loadRecents)
  const items = useMemo(() => collectItems(state, t), [state, t])
  const current = contentKey(focusedContent(state))
  const base = { filter, recents, current, activeProject: state.activeProject }
  // Orca fixes the recent order once per open, and again when the filter changes.
  const frozen = useRef<{ filter: string; keys: string[] } | null>(null)
  if (frozen.current?.filter !== filter.join()) {
    frozen.current = { filter: filter.join(), keys: recentOrder(items, base).map((i) => i.key) }
  }
  const rows = layout(items, { ...base, query, expand, frozen: frozen.current.keys })
  const projects = state.projects.map((p) => ({ id: p.id, name: p.name }))
  // Actions are always there: with nothing typed they don't hide that there is no chat.
  const hasItems = rows.some(
    (r) => r.type === 'item' && (query.trim() !== '' || r.item.kind !== 'action')
  )

  const run = (item: Item) => {
    close()
    activate(item)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (NAV_KEYS.has(e.key) || (e.ctrlKey && /^[jknp]$/.test(e.key))) {
      moved.current = true
    } else if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && projects.length > 1) {
      e.preventDefault()
      setMenu(true)
    } else if (modHeld(e.nativeEvent) && /^[1-9]$/.test(e.key)) {
      // ⌘1…9 pick a recent row with nothing typed; the sidebar's own ⌘1…9 must not also run.
      e.preventDefault()
      e.stopPropagation()
      const row = rows.find((r) => r.type === 'item' && r.digit === Number(e.key))
      if (!query.trim() && row?.type === 'item') {
        run(row.item)
      }
    }
  }
  const onValueChange = (v: string) => {
    if (v === 'create') {
      // cmdk selects the first row by itself; only a deliberate move may land on Create.
      if (!moved.current) {
        return
      }
      setArmed(query)
    }
    setValue(v)
  }
  const more = (row: Extract<Row, { type: 'more' }>) =>
    setExpand((x) => ({ ...x, [row.section]: (x[row.section] ?? 0) + 1 }))

  const empty = !hasItems
    ? filter.length
      ? [t('jump.empty.filtered'), t('jump.empty.filteredHint')]
      : query.trim()
        ? [t('jump.empty.noMatches'), null]
        : items.some((i) => i.kind !== 'action')
          ? [t('jump.empty.noOthers'), t('jump.empty.noOthersHint')]
          : [t('jump.empty.nothing'), t('jump.empty.nothingHint')]
    : null
  return (
    <CommandDialog
      open
      onOpenChange={(o) => !o && close()}
      surface="palette"
      shouldFilter={false}
      title={t('jump.title')}
      description={t('jump.description')}
      contentClassName="@container/palette top-[min(10%,4rem)] w-[900px] max-w-[96vw] max-h-[min(90vh,calc(100vh-1.5rem))] overflow-hidden"
      commandProps={{
        // cmdk names its input from this label.
        label: t('jump.placeholder'),
        value,
        onValueChange,
        loop: true,
        onKeyDown,
        onPointerMove: () => {
          moved.current = true
        },
        className: 'jump-palette-command bg-transparent [&_[cmdk-item]]:px-3 [&_[cmdk-item]]:py-2.5'
      }}
    >
      <CommandInput
        variant="palette"
        value={query}
        onValueChange={(q) => {
          setQuery(q)
          setExpand({})
          moved.current = false
        }}
        placeholder={t('jump.placeholder')}
        truncatePlaceholder
        wrapperClassName="mt-3 ml-3 mr-3 rounded-lg border border-border/55 bg-muted/28 px-3 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
        className="h-12 min-w-0 flex-1 text-sm"
        trailing={
          projects.length > 1 ? (
            <FilterMenu
              projects={projects}
              filter={filter}
              setFilter={setFilter}
              open={menu}
              setOpen={setMenu}
            />
          ) : null
        }
      />
      <FilterChips projects={projects} filter={filter} setFilter={setFilter} />
      <CommandList
        variant="palette"
        label={t('jump.title')}
        className="max-h-[min(600px,calc(100vh-14rem))] overflow-y-auto px-2.5 pt-2 pb-2.5"
      >
        {empty && (
          <div className="px-5 py-9 text-center">
            <div className="text-sm leading-5 font-medium text-muted-foreground">{empty[0]}</div>
            {empty[1] && <div className="mt-1 text-xs text-muted-foreground">{empty[1]}</div>}
          </div>
        )}
        {rows.map((row) => (
          <JumpRow
            key={row.id}
            row={row}
            onActivate={run}
            onMore={more}
            onCreate={() => {
              if (armed === query || moved.current) {
                close()
                createWorktreeChat(query.trim())
              }
            }}
          />
        ))}
      </CommandList>
      <div className="sr-only" aria-live="polite">
        {t('jump.results', { n: rows.filter((r) => r.type === 'item').length })}
      </div>
      <div className="flex items-center justify-end gap-x-1.5 border-t border-border/60 py-2.5 pr-[25px] pl-[25px] text-[11px] text-muted-foreground">
        <Hint k={t('jump.keys.enter')} label={t('jump.footer.open')} />
        <Hint k={t('jump.keys.esc')} label={t('jump.footer.close')} />
        <Hint k="↑↓" label={t('jump.footer.move')} />
        {projects.length > 1 && <Hint k={t('jump.keys.tab')} label={t('jump.footer.filter')} />}
      </div>
    </CommandDialog>
  )
}

/** The ⌘K / Ctrl-K toggle, and focus tracking for the recent lists. */
export function JumpPalette() {
  const [open, setOpen] = useState(false)
  useEffect(trackRecents, [])
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (pressed('jump', e)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    // View › Open Jump Palette in the app menu.
    const onMenu = () => setOpen((o) => !o)
    window.addEventListener('keydown', onKey)
    window.addEventListener(JUMP_EVENT, onMenu)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(JUMP_EVENT, onMenu)
    }
  }, [])
  return open ? <OpenPalette close={() => setOpen(false)} /> : null
}
