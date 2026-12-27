/** The pieces every screen of the phone app is made of: its header and the 44 px icon buttons. */
import type { ComponentProps, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronIcon } from '../components/icons'
import { cn } from '../lib/cn'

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
