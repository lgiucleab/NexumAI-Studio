/**
 * Tooltip: shadcn/ui new-york-v4 on Radix Tooltip, with Orca's keyboard-only focus opening.
 * `Tip` is the one-line form used across the app.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import * as React from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import * as TooltipPrimitive from 'radix-ui/tooltip'

import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { isKeyboardOrVirtualFocus, lastPressWasTouch } from '@/lib/keyboard/keyboard-input-modality'
import { PortalContainerContext, usePortalContainer } from './portal-container-context'

/** Shares open delays across the tooltips inside it; wrap the app once. */
function TooltipProvider({
  delayDuration = 600,
  skipDelayDuration = 0,
  disableHoverableContent = true,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  // Labels must not stay open through pointer hover and block the controls they describe.
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      disableHoverableContent={disableHoverableContent}
      {...props}
    />
  )
}

/** What a trigger and its content share: whether it is open and which element triggers it. */
type TooltipInstanceState = {
  open: boolean
  trigger: Element | null
}

/** The open tooltip's shared state. */
const TooltipInstanceContext = React.createContext<React.RefObject<TooltipInstanceState> | null>(
  null
)

/** One tooltip (Radix). */
function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const instanceRef = React.useRef<TooltipInstanceState>({ open: false, trigger: null })
  return (
    <TooltipInstanceContext value={instanceRef}>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </TooltipInstanceContext>
  )
}

/** What shows the tooltip: on hover, and on focus only when the keyboard or assistive tech moved it. */
function TooltipTrigger({
  ref,
  onFocus,
  onClickCapture,
  onClick,
  onPointerDown,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  const instanceRef = React.use(TooltipInstanceContext)
  const ariaDisabledAtClickCaptureRef = React.useRef<boolean | null>(null)
  const trackTrigger = React.useCallback(
    (node: HTMLButtonElement | null) => {
      if (instanceRef) {
        instanceRef.current.trigger = node
      }
    },
    [instanceRef]
  )
  const composedRef = useComposedRefs(ref, trackTrigger)

  return (
    <TooltipPrimitive.Trigger
      ref={composedRef}
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event)
        // Why: focus restored to the trigger after a mouse-closed dialog/menu/panel must not pop the
        // label; preventDefault skips Radix's open-on-focus unless keyboard or assistive tech moved focus.
        if (!isKeyboardOrVirtualFocus()) {
          event.preventDefault()
        }
      }}
      onClickCapture={(event) => {
        // Why: Radix Slot invokes asChild bubble onClick before this trigger's onClick, so snapshot in capture.
        ariaDisabledAtClickCaptureRef.current =
          event?.currentTarget?.getAttribute('aria-disabled') === 'true'
        onClickCapture?.(event)
      }}
      onClick={(event) => {
        const captured = ariaDisabledAtClickCaptureRef.current
        ariaDisabledAtClickCaptureRef.current = null
        const wasAriaDisabled =
          captured ?? event?.currentTarget?.getAttribute('aria-disabled') === 'true'
        onClick?.(event)
        // Why: a disabled control's tooltip says why; pressing it must not cancel or hide that.
        // Touch taps have no hover tooltip and may use onSelect to reveal an inline description.
        if (!lastPressWasTouch() && wasAriaDisabled) {
          event?.preventDefault?.()
        }
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        if (
          event?.pointerType !== 'touch' &&
          !lastPressWasTouch() &&
          event?.currentTarget?.getAttribute('aria-disabled') === 'true' &&
          Boolean(instanceRef?.current.open)
        ) {
          event.preventDefault()
        }
      }}
      {...props}
    />
  )
}

/** A larger card-style preview on hover. */
const TAB_PREVIEW_CLASSES =
  'w-64 max-w-[calc(100vw-1rem)] border border-border bg-popover p-3 text-popover-foreground shadow-floating motion-safe:animate-in motion-safe:fade-in-0 data-[state=closed]:animate-none'

// Why: the arrow tip reaches past the padding, so it stacks under the content it would paint over.
const TOOLTIP_CONTENT_BASE_CLASSES =
  'isolate z-[90] rounded-md text-xs [&>span:has(>[data-slot=tooltip-arrow])]:-z-1'

/** Tooltip looks: the dark label, or a card-style preview. */
const tooltipContentVariants = cva(TOOLTIP_CONTENT_BASE_CLASSES, {
  variants: {
    variant: {
      default:
        'pointer-events-none w-fit origin-(--radix-tooltip-content-transform-origin) animate-in bg-foreground px-3 py-1.5 text-balance text-background fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
      'tab-preview': ['pointer-events-none', TAB_PREVIEW_CLASSES],
      // Why: a preview with its own controls takes the pointer; pair it with hoverable content.
      'tab-preview-interactive': TAB_PREVIEW_CLASSES
    },
    wrap: {
      default: '',
      // Why: balanced lines in a capped box leave it part-empty; normal wrap fills each line.
      normal: 'text-wrap'
    }
  },
  defaultVariants: { variant: 'default', wrap: 'default' }
})

/** A filled arrow in the label's colour. */
const FILLED_ARROW_CLASSES =
  'translate-y-[calc(-50%_-_2px)] rounded-[2px] bg-foreground fill-foreground'

/** The arrow's look per tooltip variant. */
const tooltipArrowVariants = cva('size-2.5 rotate-45', {
  variants: {
    variant: {
      default: FILLED_ARROW_CLASSES,
      'tab-preview': FILLED_ARROW_CLASSES,
      'tab-preview-interactive': FILLED_ARROW_CLASSES
    }
  },
  defaultVariants: { variant: 'default' }
})

/** The floating label, portaled above menus and popovers. */
function TooltipContent({
  ref,
  className,
  sideOffset = 0,
  showArrow = true,
  portalContainer,
  variant,
  wrap,
  onPointerDownOutside,
  children,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> &
  VariantProps<typeof tooltipContentVariants> & {
    showArrow?: boolean
    onPlaced?: () => void
    portalContainer?: HTMLElement | null
  }) {
  const container = usePortalContainer(portalContainer)
  const instanceRef = React.use(TooltipInstanceContext)
  const trackContent = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (instanceRef) {
        instanceRef.current.open = node !== null
      }
    },
    [instanceRef]
  )
  const composedRef = useComposedRefs(ref, trackContent)

  return (
    <PortalContainerContext value={container}>
      <TooltipPrimitive.Portal container={container ?? undefined}>
        <TooltipPrimitive.Content
          ref={composedRef}
          data-slot="tooltip-content"
          sideOffset={sideOffset}
          onPointerDownOutside={(event) => {
            onPointerDownOutside?.(event)
            // Why: pressing this tooltip's open aria-disabled trigger counts as pointerdown outside content.
            const trigger = instanceRef?.current.trigger
            const target = event?.detail?.originalEvent?.target ?? event?.target
            if (
              !lastPressWasTouch() &&
              trigger &&
              target instanceof Node &&
              trigger.contains(target) &&
              trigger.getAttribute('aria-disabled') === 'true'
            ) {
              event.preventDefault()
            }
          }}
          // Tooltip portals must layer above the menus/popovers that trigger them.
          className={cn(tooltipContentVariants({ variant, wrap }), className)}
          {...props}
        >
          {children}
          {showArrow ? (
            <TooltipPrimitive.Arrow
              data-slot="tooltip-arrow"
              className={tooltipArrowVariants({ variant: variant ?? 'default' })}
            />
          ) : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </PortalContainerContext>
  )
}

/** Shows `label` when `children` (a single focusable element) is hovered or keyboard-focused. */
function Tip({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  )
}

export { Tip, Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
