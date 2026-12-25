/** The big cards of the first screens: a title and a line under it, in a row that wraps. */
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

/** One screen: its question, a line about it, and what is under them. */
export function FirstScreen(p: { title: string; body: string; children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="m-auto w-full max-w-[680px] px-6 py-10">
        <h2 className="text-xl font-semibold">{p.title}</h2>
        <p className="mt-1 mb-5 text-sm text-muted-foreground">{p.body}</p>
        {p.children}
      </div>
    </div>
  )
}

/** The look of a card. */
export const CARD =
  'flex min-w-0 cursor-pointer flex-col items-start gap-1 rounded-lg border border-border p-4 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50'

/** A card that does something, or is one of several to pick (`picked`). */
export function Card(p: {
  title: string
  hint: ReactNode
  icon?: ReactNode
  picked?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      {...(p.picked !== undefined && { role: 'radio', 'aria-checked': p.picked })}
      onClick={p.onClick}
      className={cn(CARD, p.picked && 'border-theme-accent bg-accent/60')}
    >
      <span className="flex items-center gap-2 text-sm font-medium">
        {p.icon}
        {p.title}
      </span>
      <span className="text-[13px] text-muted-foreground">{p.hint}</span>
    </button>
  )
}
