/**
 * Settings building blocks in the layout of Claude's settings: a row with its
 * title and description on the left and its control on the right, rows split
 * by thin lines (`ROWS`), a row's "Options" menu, a segmented control for small choices, and
 * the two folds: a page's "More options" and a row that opens in place. Both are native
 * `details`, so search only has to open them (`highlight.ts`).
 */
import { useState, type ReactNode } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { ToggleGroup, ToggleGroupItem } from '../../components/ui/toggle-group'
import { cn } from '../../lib/cn'

/** Class for a list of rows: no frame, a line between rows. */
export const ROWS = 'flex flex-col divide-y divide-border'

/** One setting: title and optional description, then its control. `id` is what search opens. */
export function SettingRow(p: {
  title: ReactNode
  description?: ReactNode
  children?: ReactNode
  className?: string
  id?: string
}) {
  return (
    <div
      data-setting={p.id}
      className={cn('flex min-h-14 flex-wrap items-center gap-x-6 gap-y-2 py-2.5', p.className)}
    >
      <div className="min-w-0 flex-1">
        <div className="text-sm/[1.4] text-foreground">{p.title}</div>
        {p.description && (
          <div className="mt-0.5 text-settings-detail text-muted-foreground">{p.description}</div>
        )}
      </div>
      {p.children && <div className="flex flex-none items-center gap-2">{p.children}</div>}
    </div>
  )
}

/** The arrow of a fold: right while closed, down while open. */
const ARROW =
  'size-4 flex-none text-muted-foreground transition-transform group-open/fold:rotate-90 motion-reduce:transition-none'
/** A fold's summary, without the browser's own marker. */
const SUMMARY =
  'flex cursor-pointer list-none items-center gap-2 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden'

/**
 * The less used settings of a page or form, closed until opened (by hand or by search) unless
 * `open`. `title` says what they are, else "More options"; `onOpen` runs when they are shown.
 */
export function MoreOptions(p: {
  children: ReactNode
  open?: boolean
  title?: string
  onOpen?: () => void
}) {
  const { t } = useTranslation()
  return (
    <details
      open={p.open}
      onToggle={(e) => e.currentTarget.open && p.onOpen?.()}
      className="group/fold mt-2 border-t border-border pt-1"
    >
      <summary
        className={cn(SUMMARY, 'min-h-10 text-sm text-muted-foreground hover:text-foreground')}
      >
        <ChevronRightIcon aria-hidden className={ARROW} />
        {p.title ?? t('settings.more')}
      </summary>
      <div className={ROWS}>{p.children}</div>
    </details>
  )
}

/**
 * A row whose settings open under it. They are made only once it is opened, since some ask the
 * CLIs or read saved logins; `holds` names the rows inside, so that search knows which fold to open.
 */
export function FoldRow(p: {
  title: ReactNode
  description?: ReactNode
  holds?: readonly string[]
  id?: string
  children: ReactNode
}) {
  const [opened, setOpened] = useState(false)
  return (
    <details
      data-setting={p.id}
      data-holds={p.holds?.join(' ')}
      onToggle={(e) => e.currentTarget.open && setOpened(true)}
      className="group/fold"
    >
      <summary className={cn(SUMMARY, 'min-h-14 py-2')}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm/[1.4] text-foreground">{p.title}</span>
          {p.description && (
            <span className="mt-0.5 block text-settings-detail text-muted-foreground">
              {p.description}
            </span>
          )}
        </span>
        <ChevronRightIcon aria-hidden className={ARROW} />
      </summary>
      {opened && <div className="flex flex-col gap-2 pb-4">{p.children}</div>}
    </details>
  )
}

/** What else can be done with a row, behind its "Options" button; `label` names the row's. */
export function OptionsMenu({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="sm" variant="outline" aria-label={label}>
          {t('settings.options')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A segmented control: one option on at a time (Orca's Radix toggle group; its items are radios). */
export function Segmented<T extends string>(p: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  disabled?: boolean
}) {
  return (
    <ToggleGroup
      disabled={p.disabled}
      type="single"
      variant="segmented-card"
      aria-label={p.label}
      value={p.value}
      // An empty value is a second click on the current option: a picker always keeps one.
      onValueChange={(v) => v && p.onChange(v as T)}
      className="flex w-fit bg-panel-field"
    >
      {p.options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value} className="text-[14px]">
          {o.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
