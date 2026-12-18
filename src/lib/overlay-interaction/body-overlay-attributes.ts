/**
 * Mirrors an open modal (Dialog or Sheet backdrop) onto `<body data-modal-overlay-open>` so CSS
 * and the toaster can react without a costly `body:has()` rule.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** Radix mounts a Dialog or Sheet backdrop only while it is modal; menus and popovers have none. */
export const MODAL_OVERLAY_SELECTOR =
  ":is([data-slot='dialog-overlay'], [data-slot='sheet-overlay'])"
// Radix keeps a closing overlay mounted through its fade; it must not count once closing starts.
const OPEN_MODAL_OVERLAY_SELECTOR = `${MODAL_OVERLAY_SELECTOR}:not([data-state='closed'])`
const MOUNTED_MODAL_OVERLAY_CHILD_SELECTOR = `:scope > ${MODAL_OVERLAY_SELECTOR}`
/** An open modal backdrop portalled straight into the body. */
export const MODAL_OVERLAY_CHILD_SELECTOR = `:scope > ${OPEN_MODAL_OVERLAY_SELECTOR}`

let disposeInstalledObserver: (() => void) | null = null

/** Starts mirroring body-level modal overlays onto a body attribute; returns the stop function. */
export function installBodyOverlayAttributes(): () => void {
  if (disposeInstalledObserver) {
    return disposeInstalledObserver
  }
  const body = document.body
  const observer = new MutationObserver(() => sync())
  const sync = (): void => {
    for (const overlay of body.querySelectorAll(MOUNTED_MODAL_OVERLAY_CHILD_SELECTOR)) {
      observer.observe(overlay, { attributes: true, attributeFilter: ['data-state'] })
    }
    // toggleAttribute is a no-op when the state is unchanged, so unrelated portals cost no restyle.
    body.toggleAttribute(
      'data-modal-overlay-open',
      body.querySelector(MODAL_OVERLAY_CHILD_SELECTOR) !== null
    )
  }
  sync()
  // Overlays portal as direct body children; watching only those keeps the callback off app mutations.
  observer.observe(body, { childList: true })
  disposeInstalledObserver = () => {
    observer.disconnect()
    disposeInstalledObserver = null
  }
  return disposeInstalledObserver
}
