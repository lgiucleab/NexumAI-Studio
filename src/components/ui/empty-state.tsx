/**
 * Empty state: an icon in a circle, a title and a one-line suggestion, with an optional action.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './button'

/** The shared empty state, centred in the space it fills. */
export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  children,
  className
}: {
  icon: LucideIcon
  title: string
  description?: string
  action?: { label: string; run: () => void }
  children?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('grid flex-1 place-items-center', className)}>
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <span
          data-empty-icon
          aria-hidden="true"
          className="flex size-12 items-center justify-center rounded-full bg-accent text-accent-foreground"
        >
          <Icon className="size-6" />
        </span>
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {description && (
          <p className="max-w-sm text-xs text-balance text-muted-foreground">{description}</p>
        )}
        {action && (
          <Button variant="outline" size="sm" onClick={action.run}>
            {action.label}
          </Button>
        )}
        {children}
      </div>
    </div>
  )
}
