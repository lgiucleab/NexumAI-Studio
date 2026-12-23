/**
 * Settings building blocks in the layout of Claude's settings: a row with its
 * title and description on the left and its control on the right, rows split
 * by thin lines (`ROWS`), and a segmented control for small choices.
 */
import type { ReactNode } from 'react'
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
      className={cn('flex flex-wrap items-center gap-x-6 gap-y-2 py-3.5', p.className)}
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
