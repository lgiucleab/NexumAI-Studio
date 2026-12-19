/**
 * Tab hover card: the full name, path and program of a tab whose name is cut off.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

/** Whether the tab's `.tab-label` is wider than the room it has. */
function clipped(trigger: HTMLElement | null): boolean {
  const label = trigger?.querySelector<HTMLElement>('.tab-label')
  return !!label && label.scrollWidth > label.clientWidth
}

/**
 * Wraps one tab (`children`, which holds a `.tab-label`): after the tooltip delay (600 ms) a card
 * opens below it, only while the label is clipped; it closes as the pointer leaves.
 */
export function TabHoverCard({
  children,
  title,
  description,
  program
}: {
  children: ReactNode
  title: string
  description?: string
  program: { icon: ReactNode; name: string }
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLElement>(null)

  // A tab that widens until its name fits closes its card.
  useEffect(() => {
    const label = triggerRef.current?.querySelector<HTMLElement>('.tab-label')
    if (!open || !label) {
      return
    }
    const observer = new ResizeObserver(() => !clipped(triggerRef.current) && setOpen(false))
    observer.observe(label)
    return () => observer.disconnect()
  }, [open, title])

  // Its own provider (same 600 ms delay as the app's), so a tab renders anywhere.
  return (
    <TooltipProvider>
      <Tooltip
        open={open}
        onOpenChange={(next) => setOpen(next && clipped(triggerRef.current))}
        disableHoverableContent
      >
        <TooltipTrigger
          ref={(node) => {
            triggerRef.current = node
          }}
          asChild
          onFocus={(event) => {
            // Nested controls (the tab's ×) own their focus hints.
            if (event.target !== event.currentTarget) {
              event.preventDefault()
            }
          }}
        >
          {children}
        </TooltipTrigger>
        <TooltipContent
          variant="tab-preview"
          showArrow={false}
          side="bottom"
          align="start"
          sideOffset={4}
          data-tab-hover-card
          // React bubbles portal events to the tab, whose handlers would act on it.
          onPointerDown={stop}
          onMouseDown={stop}
          onClick={stop}
        >
          <div className="space-y-2 text-left">
            <div className="space-y-1">
              <div className="font-medium break-words">{title}</div>
              {description && <div className="break-all text-muted-foreground">{description}</div>}
            </div>
            <div className="flex items-center gap-2 text-muted-foreground">
              <span aria-hidden className="flex h-4 min-w-4 shrink-0 items-center justify-center">
                {program.icon}
              </span>
              <span className="min-w-0 break-all">{program.name}</span>
            </div>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

/** Keeps a card event from reaching the tab underneath. */
function stop(event: SyntheticEvent): void {
  event.stopPropagation()
}
