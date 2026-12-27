/**
 * The one shape of every step in a chat: an icon, what happened, a short detail, and a body it
 * opens to (after shadcn's AI elements).
 */
import type { LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { ChevronIcon } from '../../components/icons'
import { cn } from '../../lib/cn'

/** Props: `open` holds until the user toggles the row; `onClick` is for a row with no body. */
type Props = {
  icon: LucideIcon
  title: ReactNode
  detail?: ReactNode
  /** The whole path or address, on hover. */
  hint?: string
  tone?: 'running' | 'error' | 'pending'
  /** A heading of other rows: in the text's own colour. */
  strong?: boolean
  open?: boolean
  onClick?: () => void
  children?: ReactNode
}

/** The row, and its body while open. */
export function StepRow(p: Props) {
  const [toggled, setToggled] = useState<boolean | null>(null)
  const open = toggled ?? p.open ?? false
  const Icon = p.icon
  const look = cn(
    'flex min-h-7 w-full items-center gap-2 rounded-md text-left text-[13px] text-muted-foreground',
    p.strong && 'text-foreground',
    p.tone === 'error' && 'text-red',
    p.tone === 'pending' && 'opacity-65'
  )
  const line = (
    <>
      <Icon aria-hidden className="size-3.5 flex-none" />
      <span className={cn('min-w-0 truncate', p.tone === 'running' && 'shimmer')}>{p.title}</span>
      {/* Keeps the two apart when read aloud. */}
      {p.detail && ' '}
      {p.detail && (
        <span className="flex-none text-[12px] text-muted-foreground tabular-nums">{p.detail}</span>
      )}
    </>
  )
  const press = p.children ? () => setToggled(!open) : p.onClick
  return (
    <div>
      {press ? (
        <button
          type="button"
          title={p.hint}
          aria-expanded={p.children ? open : undefined}
          onClick={press}
          className={cn(
            look,
            'outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
            p.tone !== 'error' && 'hover:text-foreground'
          )}
        >
          {line}
          {p.children && (
            <ChevronIcon
              className={cn('flex-none text-faint transition-transform', open && 'rotate-90')}
            />
          )}
        </button>
      ) : (
        <div title={p.hint} className={look}>
          {line}
        </div>
      )}
      {open && p.children && (
        <div className="flex flex-col gap-0.5 pt-0.5 pb-1.5 pl-[22px]">{p.children}</div>
      )}
    </div>
  )
}
