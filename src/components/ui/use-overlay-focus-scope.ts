/**
 * Registers an open overlay with the focus-ownership helpers, and its parent scope for portaled children.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
  type RefCallback,
  type RefObject
} from 'react'
import { useComposedRefs } from 'radix-ui/internal'
import {
  markOverlayExitInterrupted,
  recordOverlayFocusScopeCleanup,
  registerOverlayFocusOwner
} from '@/lib/overlay-interaction/overlay-focus-ownership'

/** The focus scope of the overlay a child is rendered in (null outside overlays). */
export const OverlayFocusScope = createContext<RefObject<HTMLDivElement | null> | null>(null)

/** Optional listener told when an overlay inside it opens or closes. */
export const OverlayActivityOwner = createContext<
  ((overlay: HTMLElement, open: boolean) => void) | null
>(null)

/** Ref for an overlay's content: registers it as a focus owner under its parent scope while open. */
export function useOverlayFocusScope(forwardedRef?: Ref<HTMLDivElement>): {
  ref: RefCallback<HTMLDivElement>
  scope: RefObject<HTMLDivElement | null>
} {
  const parent = useContext(OverlayFocusScope)
  const activityOwner = useContext(OverlayActivityOwner)
  const scope = useRef<HTMLDivElement>(null)
  const [owner, setOwner] = useState<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    if (owner) {
      registerOverlayFocusOwner(owner, () => parent?.current ?? null)
      const reportActivity = () => activityOwner?.(owner, owner.dataset.state !== 'closed')
      reportActivity()
      const observer = new MutationObserver(() => {
        reportActivity()
        if (owner.dataset.state === 'open') {
          registerOverlayFocusOwner(owner, () => parent?.current ?? null)
        }
      })
      observer.observe(owner, { attributes: true, attributeFilter: ['data-state'] })
      return () => {
        observer.disconnect()
        // Exits started after suppression have no animation for the visibility listener to settle.
        if (owner.ownerDocument.hidden) {
          markOverlayExitInterrupted(owner)
        } else {
          recordOverlayFocusScopeCleanup(owner)
        }
        activityOwner?.(owner, false)
      }
    }
    return undefined
  }, [activityOwner, owner, parent])
  const ref = useComposedRefs(forwardedRef, scope, setOwner)
  return { ref, scope }
}
