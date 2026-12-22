/**
 * The Jump palette's rows (Orca's `worktree-jump/rows`): chat and terminal rows with a live dot
 * on the icon, project rows, action and settings rows, section headers, "N more" and Create.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Compass, FolderTree, Plus, Settings, SquareTerminal } from 'lucide-react'
import { ClientBadge } from '../../components/ClientBadge'
import { CommandItem } from '../../components/ui/command'
import { cn } from '../../lib/cn'
import { modLabel } from '../../lib/platform'
import type { Item, Pip, Row } from './model'

/** Orca's small badge ("Current", "Project", "Settings"). */
const BADGE =
  'shrink-0 self-center rounded-[6px] border border-border/60 bg-background/45 px-1.5 py-px text-[9px] leading-normal font-medium text-muted-foreground/88'
/** The location chip on the right. */
const CHIP =
  'inline-flex max-w-[260px] items-center gap-1.5 truncate rounded-md border border-border bg-muted px-2 py-1 text-[11px] leading-none font-semibold'
/** The separator between project and branch (punctuation, not words). */
const SEP = '·'
/** A key cap. */
const CAP =
  'rounded-[4px] border border-border/60 bg-background/45 px-1 py-px text-[9px] text-muted-foreground/88'

/** Orca's age token: <1m, Nm, Nh under two days, else Nd. */
export function ageText(at: number, t: TFunction): string | null {
  if (!at) {
    return null
  }
  const minutes = Math.floor((Date.now() - at) / 60_000)
  if (minutes < 1) {
    return t('jump.age.underMinute')
  }
  if (minutes < 60) {
    return t('jump.age.minutes', { n: minutes })
  }
  const hours = Math.floor(minutes / 60)
  return hours < 48
    ? t('jump.age.hours', { n: hours })
    : t('jump.age.days', { n: Math.floor(hours / 24) })
}

/** The title with its matched words marked. */
export function Marked({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const out: ReactNode[] = []
  let at = 0
  for (const [a, b] of ranges) {
    out.push(
      text.slice(at, a),
      <mark
        key={a}
        className="bg-transparent text-foreground underline decoration-foreground/40 underline-offset-2"
      >
        {text.slice(a, b)}
      </mark>
    )
    at = b
  }
  out.push(text.slice(at))
  return <>{out}</>
}

/** The live dot on a chat's icon. */
function PipDot({ pip }: { pip: Pip }) {
  const { t } = useTranslation()
  if (!pip) {
    return null
  }
  return (
    <span
      aria-label={t(`activity.status.${pip}`)}
      title={t(`activity.status.${pip}`)}
      className="absolute -right-0.5 -bottom-0.5 rounded-full bg-popover ring-2 ring-popover"
    >
      {pip === 'working' ? (
        <span className="block size-2 animate-spin rounded-full border-[1.5px] border-yellow-500 border-r-transparent" />
      ) : (
        <span
          className={cn(
            'block size-2 rounded-full',
            pip === 'permission'
              ? 'bg-orange-500'
              : pip === 'failed'
                ? 'bg-[#ff6568]'
                : 'bg-emerald-500'
          )}
        />
      )}
    </span>
  )
}

/** A row's icon. */
function Lead({ item }: { item: Item }) {
  const icon =
    item.kind === 'chat' ? (
      <ClientBadge client={item.client} size={14} />
    ) : item.kind === 'terminal' ? (
      <SquareTerminal className="size-3.5" />
    ) : item.kind === 'project' ? (
      <FolderTree className="size-3.5" />
    ) : item.badge === 'settings' ? (
      <Settings className="size-3.5" />
    ) : (
      <Compass className="size-3.5" />
    )
  return (
    <span className="relative flex h-5 w-4 shrink-0 items-center justify-center self-start text-muted-foreground">
      {icon}
      {item.kind === 'chat' && <PipDot pip={item.pip} />}
    </span>
  )
}

/** One item row. */
function ItemRow({ row, onSelect }: { row: Extract<Row, { type: 'item' }>; onSelect: () => void }) {
  const { t } = useTranslation()
  const { item } = row
  const age = 'at' in item ? ageText(item.at, t) : null
  const place =
    item.kind === 'chat' || item.kind === 'terminal' ? (
      <span className={CHIP}>
        {item.projectName}
        {item.kind === 'chat' && item.branch && (
          <span className="font-medium text-muted-foreground">
            {SEP} {item.branch}
          </span>
        )}
      </span>
    ) : item.kind === 'project' && item.branch ? (
      <span className={CHIP}>{item.branch}</span>
    ) : null
  return (
    <CommandItem value={row.id} shape="palette-row" selection="palette" onSelect={onSelect}>
      <Lead item={item} />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-2 overflow-hidden">
          <span className="truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground">
            <Marked text={item.title} ranges={row.ranges} />
          </span>
          {age && (
            <span
              aria-label={t('jump.lastActive', { age })}
              className="shrink-0 text-[11px] font-medium text-muted-foreground/70 tabular-nums"
            >
              {age}
            </span>
          )}
          {row.current && <span className={BADGE}>{t('jump.current')}</span>}
          {item.kind === 'project' && <span className={BADGE}>{t('jump.badge.project')}</span>}
          {item.kind === 'action' && <span className={BADGE}>{t(`jump.badge.${item.badge}`)}</span>}
        </span>
        {item.kind === 'action' && item.description && (
          <span className="mt-1 block truncate text-[12px] leading-5 text-muted-foreground/88">
            {item.description}
          </span>
        )}
      </span>
      <span className="flex max-w-[40%] min-w-0 shrink-0 items-center justify-end gap-1.5">
        {place}
        {row.digit && (
          <span className="inline-flex items-center gap-0.5">
            <span className={CAP}>{modLabel.replace('+', '')}</span>
            <span className={CAP}>{row.digit}</span>
          </span>
        )}
      </span>
    </CommandItem>
  )
}

/** Any row. `onCreate` gets whether the pointer chose it. */
export function JumpRow({
  row,
  onActivate,
  onMore,
  onCreate
}: {
  row: Row
  onActivate: (item: Item) => void
  onMore: (row: Extract<Row, { type: 'more' }>) => void
  onCreate: () => void
}) {
  const { t } = useTranslation()
  if (row.type === 'header') {
    return (
      <div className="mx-0.5 mt-2.5 mb-1 h-4 truncate px-3 text-[11px] leading-4 font-medium tracking-wider text-muted-foreground/70 uppercase first:mt-0.5">
        {t(`jump.sections.${row.label}`)}
      </div>
    )
  }
  if (row.type === 'more') {
    return (
      <CommandItem
        value={row.id}
        selection="palette"
        onSelect={() => onMore(row)}
        className="group mx-0.5 mt-1 min-h-0 gap-2 py-1.5 text-[12px] text-muted-foreground data-[selected=true]:bg-accent/60"
      >
        {t('jump.more', { n: row.count })}
        <span className="ml-auto h-6 shrink-0 rounded-md border border-input bg-background px-2 text-xs leading-6 font-medium text-foreground">
          {t('jump.seeMore')}
        </span>
      </CommandItem>
    )
  }
  if (row.type === 'create') {
    return (
      <CommandItem
        value={row.id}
        selection="palette"
        onSelect={onCreate}
        className="group mx-0.5 mt-1 flex items-center gap-3 rounded-lg border border-transparent px-3 py-1.5"
      >
        <span className="grid size-5 place-items-center rounded-full border border-dashed border-border/60 bg-muted/25">
          <Plus className="size-[13px]" />
        </span>
        <span className="truncate text-[14px] font-semibold tracking-[-0.01em]">
          {t('jump.create', { text: row.query })}
        </span>
      </CommandItem>
    )
  }
  return <ItemRow row={row} onSelect={() => onActivate(row.item)} />
}
