/**
 * The Jump palette's project filter (Orca's `PaletteFilterMenu` and `PaletteFilterChips`):
 * a Filter button (Tab opens it) with a searchable project list, and chips under the input.
 * Nexum has no remote hosts yet, so Projects is the only axis.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ListFilter, X } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { cn } from '../../lib/cn'

type Project = { id: string; name: string }
/** The separator between chips (punctuation, not words). */
const SEP = '·'

/** A project's row key in the filter menu. */
const projectKey = (p: Project) => p.id

/** The Filter button and its menu. */
export function FilterMenu({
  projects,
  filter,
  setFilter,
  open,
  setOpen
}: {
  projects: Project[]
  filter: string[]
  setFilter: (ids: string[]) => void
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  // The windowed list needs stable rows between renders.
  const shown = useMemo(
    () => projects.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())),
    [projects, q]
  )
  const toggle = (id: string) =>
    setFilter(filter.includes(id) ? filter.filter((x) => x !== id) : [...filter, id].toSorted())
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        setQ('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant={filter.length ? 'secondary' : 'outline'}
          size="xs"
          className="ml-2"
          aria-label={t('jump.filter.trigger')}
        >
          <ListFilter className="size-3.5" />
          {t('jump.filter.button')}
          {filter.length > 0 && (
            <span className="rounded-full bg-primary/85 px-1.5 text-[10px] font-semibold text-primary-foreground tabular-nums">
              {filter.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-[290px] p-0">
        <div className="border-b border-border p-1.5">
          <Input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('jump.filter.search')}
            aria-label={t('jump.filter.search')}
            className="h-7 text-xs"
          />
        </div>
        <div
          ref={setScroller}
          role="menu"
          aria-label={t('jump.filter.projects')}
          className="max-h-64 overflow-y-auto p-1"
        >
          {/* Orca's PaletteFilterFieldOptions: windowed, overscan 8. */}
          <VirtualizedList
            rows={shown}
            getRowKey={projectKey}
            scrollElement={scroller}
            estimateRowHeightPx={32}
            renderRow={(p) => (
              <button
                key={p.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={filter.includes(p.id)}
                onClick={() => toggle(p.id)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
              >
                <span
                  className={cn(
                    'grid size-3.5 place-items-center rounded-[3px] border border-input',
                    filter.includes(p.id) && 'border-primary bg-primary text-primary-foreground'
                  )}
                >
                  {filter.includes(p.id) && <Check className="size-2.5" />}
                </span>
                <span className="truncate">{p.name}</span>
              </button>
            )}
          />
          {shown.length === 0 && (
            <div className="px-2 py-3 text-center text-xs text-muted-foreground">
              {t('jump.filter.none')}
            </div>
          )}
        </div>
        {filter.length > 0 && (
          <div className="flex items-center justify-between border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
            {t('jump.filter.active', { n: filter.length })}
            <button
              type="button"
              onClick={() => setFilter([])}
              className="flex items-center gap-1 hover:text-foreground"
            >
              <X className="size-3" />
              {t('jump.filter.clear')}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** The chips under the input while the filter is on; a click removes one. */
export function FilterChips({
  projects,
  filter,
  setFilter
}: {
  projects: Project[]
  filter: string[]
  setFilter: (ids: string[]) => void
}) {
  const { t } = useTranslation()
  if (!filter.length) {
    return null
  }
  const name = (id: string) => projects.find((p) => p.id === id)?.name ?? id
  return (
    <div className="mt-2 flex h-6 items-center gap-1.5 pr-[25px] pl-[25px] text-[11px] text-muted-foreground">
      <ListFilter className="size-3" aria-hidden />
      <span className="sr-only">{t('jump.filter.scopedTo')}</span>
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {filter.map((id, n) => (
          <span key={id} className="flex items-center gap-1">
            {n > 0 && <span className="opacity-50">{SEP}</span>}
            <button
              type="button"
              aria-label={t('jump.filter.remove', { name: name(id) })}
              onClick={() => setFilter(filter.filter((x) => x !== id))}
              className="group/chip flex h-6 max-w-[140px] items-center gap-1 rounded-sm px-1.5 hover:text-foreground focus-visible:bg-accent"
            >
              <span className="truncate">{name(id)}</span>
              <X className="size-2.5 opacity-0 group-hover/chip:opacity-100 group-focus-visible/chip:opacity-100" />
            </button>
          </span>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setFilter([])}
        className="-mr-1.5 ml-1 rounded-md px-1.5 py-0.5 hover:bg-accent"
      >
        {t('jump.filter.clear')}
      </button>
    </div>
  )
}
