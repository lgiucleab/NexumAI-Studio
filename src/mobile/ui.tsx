/** The pieces the phone app's screens are made of. */
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpIcon, ChevronIcon } from '../components/icons'
import { Button } from '../components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '../components/ui/sheet'
import { cn } from '../lib/cn'
import type { LinkState } from './link'

/** A round button with an icon, big enough for a finger. `label` is what it is called. */
export function IconButton({
  label,
  className,
  ...rest
}: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        'grid size-11 flex-none place-items-center rounded-xl text-muted-foreground active:bg-default disabled:opacity-40 [&_svg]:size-5',
        className
      )}
      {...rest}
    />
  )
}

/** The top of a screen: a way back, a title with a line under it, and the screen's buttons. */
export function Header(p: {
  title: ReactNode
  sub?: ReactNode
  onBack?: () => void
  children?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <header className="flex min-h-[62px] flex-none items-center gap-1 border-b border-border px-2 pt-[max(env(safe-area-inset-top),8px)] pb-2">
      {p.onBack && (
        <IconButton label={t('mobile.back')} onClick={p.onBack}>
          <ChevronIcon className="rotate-180" />
        </IconButton>
      )}
      <div className={cn('min-w-0 flex-1', !p.onBack && 'pl-2')}>
        <h1 className="truncate text-[15px] font-medium">{p.title}</h1>
        <div className="truncate text-[12px] text-muted-foreground">{p.sub}</div>
      </div>
      {p.children}
    </header>
  )
}

/** The computer's name, or "Computer offline" / "Connecting…". */
export function Connection({ state, computer }: { state: LinkState; computer?: string | null }) {
  const { t } = useTranslation()
  const on = state === 'online'
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('h-[7px] w-[7px] rounded-full', on ? 'bg-green' : 'bg-input')} />
      {on
        ? computer || t('mobile.online')
        : t(state === 'offline' ? 'mobile.offline' : 'mobile.connecting')}
    </span>
  )
}

/** A line across the screen that explains what is shown. */
export function Banner({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="border-b border-border bg-default px-4 py-2 text-[13px]">
      {children}
    </p>
  )
}

/** The bar at the bottom of a screen. */
export function Foot({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-none flex-col gap-2 border-t border-border px-3 pt-2.5 pb-[max(env(safe-area-inset-bottom),14px)]',
        className
      )}
    >
      {children}
    </div>
  )
}

/** A full-width button a thumb hits. */
export function BigButton(p: ComponentProps<typeof Button>) {
  return <Button {...p} className={cn('h-11 w-full rounded-xl', p.className)} />
}

/** The class of text boxes; 16 px, or an iPhone zooms the page in. */
export const BOX =
  'w-full resize-none rounded-xl border border-input bg-transparent px-3 py-2.5 text-[16px] outline-none placeholder:text-faint focus:border-attention'

/** A label over what it names. */
export function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12px] text-muted-foreground">{label}</span>
      {children}
    </label>
  )
}

/** The round send button. */
export function SendButton({ label, ...rest }: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      className="grid size-11 flex-none place-items-center rounded-full bg-theme-accent-fill text-theme-accent-foreground disabled:opacity-40"
      {...rest}
    >
      {rest.children ?? <ArrowUpIcon />}
    </button>
  )
}

/** Choices that slide in from the bottom; `onClose` when it is dismissed. */
export function BottomSheet(p: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet open onOpenChange={(open) => !open && p.onClose()}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="mx-auto max-h-[85dvh] max-w-[560px] gap-2 overflow-y-auto rounded-t-2xl px-4 pt-4 pb-[max(env(safe-area-inset-bottom),16px)]"
      >
        <SheetTitle className="text-[15px] font-medium">{p.title}</SheetTitle>
        {p.children}
      </SheetContent>
    </Sheet>
  )
}

/** Whether the connection is gone for more than a moment. */
export function useGone(state: LinkState): boolean {
  const [gone, setGone] = useState(false)
  const online = state === 'online'
  useEffect(() => {
    const timer = setTimeout(() => setGone(!online), online ? 0 : 1500)
    return () => clearTimeout(timer)
  }, [online])
  return gone && !online
}

/** "14:20", or the day too when it was not today. */
export function clock(at: number, language: string): string {
  const day = new Date(at)
  const today = day.toDateString() === new Date().toDateString()
  return day.toLocaleString(language, {
    ...(today ? {} : { day: 'numeric', month: 'short' }),
    hour: '2-digit',
    minute: '2-digit'
  })
}
