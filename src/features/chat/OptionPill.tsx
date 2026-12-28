/** A small pill in the composer that opens a menu of choices (model, effort, permissions, account). */
import type { ReactNode } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { cn } from '../../lib/cn'

/** One choice: its value (null = the CLI's default), its label and what it does, in a sentence. */
export type Choice<V> = { value: V; label: ReactNode; about?: string }

/** Props: the pill's text, the menu heading, the choices, and what picking one calls. */
type Props<V> = {
  label: ReactNode
  heading: ReactNode
  choices: Choice<V>[]
  /** The choice in use, which the menu marks. */
  value: V
  onPick: (value: V) => void
  attention?: boolean
  /** Why some choices are missing. */
  note?: string
}

/** The pill and its menu. */
export function OptionPill<V>(p: Props<V>) {
  const { label, heading, choices, value, onPick, attention, note } = p
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs whitespace-nowrap text-muted-foreground hover:bg-default hover:text-foreground',
            attention && 'bg-warn-bg text-warn-text'
          )}
        >
          {label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start">
        <DropdownMenuLabel>{heading}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={String(choices.findIndex((c) => c.value === value))}>
          {choices.map((c, i) => (
            <DropdownMenuRadioItem
              key={i}
              value={String(i)}
              indicator="check"
              onSelect={() => onPick(c.value)}
            >
              <span className="flex max-w-72 flex-col">
                {c.label}
                {c.about && <span className="text-xs text-muted-foreground">{c.about}</span>}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {note && <p className="px-2 py-1.5 text-xs text-warning">{note}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
