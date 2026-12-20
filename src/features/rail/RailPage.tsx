/**
 * The frame every rail page uses (Orca's `components/rail-page/`): a 52 px header band with the
 * title, an optional count and actions, an optional 42 px toolbar band, and the page's body
 * scrolling below, all on a 24 px gutter. `useEscToWorkspaces` makes Esc go back, as in Orca.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'

/** Where Esc must not leave the page: a field, a menu, a dialog or an editor has it. */
const KEEPS_ESC =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], .xterm'

/** Esc on a rail page shows the workspaces again, unless something on the page used it. */
export function useEscToWorkspaces() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) {
        return
      }
      if (e.target instanceof Element && e.target.closest(KEEPS_ESC)) {
        return
      }
      useApp.getState().setScreen('work')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** The header band: title, count and the page's actions on the right. */
export function RailPageHeader({
  title,
  count,
  meta,
  actions
}: {
  title: string
  /** A true total; left out when unknown. */
  count?: number | null
  /** Muted context after the title. */
  meta?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header
      data-rail-page-header=""
      // Room on the right for the window controls on Windows and Linux.
      className="flex h-13 shrink-0 items-center gap-2.5 border-b border-border pr-[max(1.5rem,calc(var(--wc)+0.75rem))] pl-6"
    >
      <h2 className="truncate text-[15px] font-semibold">{title}</h2>
      {count != null && (
        <span className="rounded-full bg-default px-1.5 text-[12px] text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
      {meta && <span className="truncate text-[13px] text-faint">{meta}</span>}
      <div className="ml-auto flex flex-none items-center gap-2">{actions}</div>
    </header>
  )
}

/** The optional toolbar band under the header (search, filters). */
export function RailPageToolbar({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-10.5 shrink-0 items-center gap-2 border-b border-border px-6">
      {children}
    </div>
  )
}

/** A page: its header, optional toolbar, and its body. */
export function RailPage({
  label,
  header,
  toolbar,
  children,
  className,
  scrollRef
}: {
  label: string
  header: ReactNode
  toolbar?: ReactNode
  children: ReactNode
  className?: string
  /** Gets the body's scroller, for pages whose lists are windowed. */
  scrollRef?: (el: HTMLDivElement | null) => void
}) {
  return (
    <section aria-label={label} className="flex min-h-0 flex-1 flex-col">
      {header}
      {toolbar}
      <div
        ref={scrollRef}
        className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto', className)}
      >
        {children}
      </div>
    </section>
  )
}

/** Orca's filter pills, one choice at a time. */
export function FilterPills<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-full border border-input px-2.5 py-0.5 text-[12px] text-muted-foreground hover:text-foreground',
            o.value === value && 'bg-default text-foreground'
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A rail page's search field. */
export function RailPageSearch({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <input
      type="search"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 w-56 rounded-md border border-input bg-transparent px-2 text-[12.5px] outline-none placeholder:text-faint focus:border-muted-foreground"
    />
  )
}
