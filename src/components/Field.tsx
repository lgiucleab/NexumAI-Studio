/** A form field under its visible name, with a line of help. */
import type { ReactNode } from 'react'

/**
 * Names the control in `children`: give it the id `htmlFor`, and `aria-describedby`
 * `<htmlFor>-hint` when there is a `hint`.
 */
export function Field(p: { label: string; htmlFor?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={p.htmlFor} className="text-[13px] text-muted-foreground">
        {p.label}
      </label>
      {p.children}
      {p.hint && (
        <p id={p.htmlFor && `${p.htmlFor}-hint`} className="text-[12px] text-muted-foreground">
          {p.hint}
        </p>
      )}
    </div>
  )
}
