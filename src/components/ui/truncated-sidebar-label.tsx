/**
 * Sidebar label that truncates with an ellipsis and explains itself in a tooltip when cut off.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import React, { useCallback, useLayoutEffect, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip'
import { cn } from '@/lib/utils'
import { observeElementResize } from '@/lib/dom/shared-resize-observer'

/** Whether a label's text overflows its box (vertical overflow only when asked, ignoring 1 px rounding). */
export function isSidebarLabelTruncated(
  element: Pick<HTMLElement, 'clientWidth' | 'scrollWidth'> &
    Partial<Pick<HTMLElement, 'clientHeight' | 'scrollHeight'>>,
  options?: { checkVerticalTruncation?: boolean }
): boolean {
  if (element.scrollWidth > element.clientWidth) {
    return true
  }
  if (
    options?.checkVerticalTruncation &&
    element.scrollHeight !== undefined &&
    element.clientHeight !== undefined
  ) {
    return element.scrollHeight > element.clientHeight + 1
  }
  return false
}

/** Label looks: plain, a small meta line, or a shortcut title that wraps in narrow rows. */
type TruncatedSidebarLabelVariant = 'default' | 'meta' | 'shortcutTitle'

const VARIANT_CLASS_NAMES: Readonly<Record<TruncatedSidebarLabelVariant, string>> = {
  default: 'block min-w-0 truncate',
  // Why: a 1em line box crops CJK glyphs; the negative margin keeps the taller box from growing the row.
  meta: 'block min-w-0 truncate -my-0.5 text-[11px] leading-3.75 text-muted-foreground',
  shortcutTitle:
    'block min-w-0 truncate text-sm @max-[416px]/shortcut-row:whitespace-normal @max-[416px]/shortcut-row:line-clamp-2'
}

/** Props of `TruncatedSidebarLabel`. */
type TruncatedSidebarLabelProps = {
  variant?: TruncatedSidebarLabelVariant
  text: string
  className?: string
  tooltipEnabled?: boolean
  tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  tooltipSideOffset?: number
  checkVerticalTruncation?: boolean
}

/** A one-line label that shows its full text in a tooltip only when it is cut off. */
export function TruncatedSidebarLabel({
  text,
  className,
  variant = 'default',
  tooltipEnabled = true,
  tooltipSide = 'right',
  tooltipSideOffset = 8,
  checkVerticalTruncation = false
}: TruncatedSidebarLabelProps): React.JSX.Element {
  const nodeRef = React.useRef<HTMLSpanElement | null>(null)
  const stopObservingRef = React.useRef<(() => void) | null>(null)
  const [truncated, setTruncated] = useState(false)

  const measureTruncated = useCallback(
    (element: HTMLSpanElement | null) => {
      const nextTruncated =
        tooltipEnabled && element
          ? isSidebarLabelTruncated(element, { checkVerticalTruncation })
          : false
      setTruncated((current) => (current === nextTruncated ? current : nextTruncated))
    },
    [checkVerticalTruncation, tooltipEnabled]
  )

  const handleRef = useCallback(
    (node: HTMLSpanElement | null): void => {
      stopObservingRef.current?.()
      stopObservingRef.current = null

      nodeRef.current = node
      if (!node || !tooltipEnabled) {
        return
      }

      const updateTruncated = () => measureTruncated(node)
      if (typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', updateTruncated)
        stopObservingRef.current = () => window.removeEventListener('resize', updateTruncated)
        return
      }

      stopObservingRef.current = observeElementResize(node, updateTruncated)
    },
    [measureTruncated, tooltipEnabled]
  )

  // Text can change scrollWidth without firing ResizeObserver; remeasure without remounting the observer.
  useLayoutEffect(() => {
    measureTruncated(nodeRef.current)
  }, [measureTruncated, text])

  const label = (
    <span ref={handleRef} className={cn(VARIANT_CLASS_NAMES[variant], className)}>
      {text}
    </span>
  )

  if (!tooltipEnabled || !truncated) {
    return label
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{label}</TooltipTrigger>
      <TooltipContent
        side={tooltipSide}
        sideOffset={tooltipSideOffset}
        className="max-w-80 whitespace-normal break-all text-left"
      >
        {text}
      </TooltipContent>
    </Tooltip>
  )
}
