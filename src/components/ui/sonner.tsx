/**
 * Toaster: shadcn/ui new-york-v4 on sonner, with Orca's icons, lifted notice surface and modal
 * layering. Bottom-right, three visible, errors leave after 8 s, others after 4 s,
 * above the message box so Send is never covered.
 * Orca's notification-card stack and toast telemetry are not ported (Nexum has neither).
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon
} from 'lucide-react'
import { useRef, type SyntheticEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Toaster as Sonner, type ToasterProps } from 'sonner'
import { MODAL_OVERLAY_CHILD_SELECTOR } from '../../lib/overlay-interaction/body-overlay-attributes'
import { useThemePref } from '../../lib/theme'
import { useToasterModalLayer } from './toaster-modal-layer'

/** True while a real modal is open; Radix menus and selects also set body pointer-events:none. */
function isModalOverlayOpen(element: Element): boolean {
  return element.ownerDocument.body.querySelector(MODAL_OVERLAY_CHILD_SELECTOR) !== null
}

/** Behind a modal, a toast's own controls (but not its close button) must not act. */
function blockModalToastInteraction(event: SyntheticEvent): void {
  const target = event.target
  if (
    target instanceof Element &&
    target.closest('[data-sonner-toast]') !== null &&
    target.closest('[data-close-button]') === null &&
    isModalOverlayOpen(target)
  ) {
    event.preventDefault()
    event.stopPropagation()
  }
}

// shortcut: clears a message box of up to five lines, measure the box when longer ones get covered
const TOASTER_OFFSET = { bottom: 'calc(12rem + env(safe-area-inset-bottom, 0px))', right: '1rem' }

const TOASTER_STYLE: React.CSSProperties & Record<`--${string}`, string> = {
  '--normal-bg': 'var(--notice-surface)',
  '--normal-text': 'var(--foreground)',
  '--normal-border': 'var(--notice-border)',
  '--border-radius': 'var(--radius-lg, 0.5rem)',
  '--width': 'min(26rem, calc(100vw - 2rem))'
}

/** The app's one toaster; mount it once in the shell. */
const Toaster = ({ toastOptions, ...props }: ToasterProps) => {
  const { t } = useTranslation()
  const theme = useThemePref()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const { raised } = useToasterModalLayer(wrapperRef)

  return (
    <div
      ref={wrapperRef}
      data-toasts-raised={raised ? '' : undefined}
      onPointerDownCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-close-button]') &&
          isModalOverlayOpen(event.target)
        ) {
          // Toast interactions must not reach the backdrop or move modal focus.
          event.preventDefault()
          event.stopPropagation()
        } else if (!raised) {
          blockModalToastInteraction(event)
        }
      }}
      onClickCapture={raised ? undefined : blockModalToastInteraction}
      onAuxClickCapture={raised ? undefined : blockModalToastInteraction}
      onContextMenuCapture={raised ? undefined : blockModalToastInteraction}
    >
      <Sonner
        theme={theme}
        position="bottom-right"
        offset={TOASTER_OFFSET}
        mobileOffset={TOASTER_OFFSET}
        visibleToasts={3}
        duration={4000}
        className="toaster group"
        icons={{
          success: <CircleCheckIcon className="size-4" />,
          info: <InfoIcon className="size-4" />,
          warning: <TriangleAlertIcon className="size-4" />,
          error: <OctagonXIcon className="size-4" />,
          loading: <Loader2Icon className="size-4 animate-spin" />
        }}
        style={TOASTER_STYLE}
        containerAriaLabel={t('ui.toast.notifications')}
        {...props}
        toastOptions={{ closeButtonAriaLabel: t('ui.toast.close'), ...toastOptions }}
      />
    </div>
  )
}

export { Toaster }
