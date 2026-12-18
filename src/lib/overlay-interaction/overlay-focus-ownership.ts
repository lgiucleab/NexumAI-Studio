/**
 * Focus hand-back for the overlay primitives (dialog, sheet, popover, menus, select). Radix
 * returns focus to an overlay's trigger when it closes; if the window was hidden while the
 * overlay closed and something else took focus meanwhile, that late return would steal it.
 * Portaled children (a menu opened from a dialog) count as part of their parent's scope.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 * Trimmed to what Nexum's primitives use (Orca's overlay listeners and visible-overlay queries are not ported).
 */

const overlayParents = new WeakMap<HTMLElement, () => HTMLElement | null>()
let hideGeneration = 0
const exitGenerations = new WeakMap<Element, number | 'interrupted'>()

/** A focus handler Radix calls with its (cancelable) focus event. */
type FocusEventHandler = (event: Event) => void

/** Whether `target` is inside `owner`, following portaled children back to their parent scope. */
export function overlayFocusContains(owner: HTMLElement, target: Element): boolean {
  for (let scope: Element | null = target; scope;) {
    if (owner.contains(scope)) {
      return true
    }
    scope =
      (scope instanceof HTMLElement ? overlayParents.get(scope)?.() : undefined) ??
      scope.parentElement
  }
  return false
}

/** Registers an open overlay and the scope it was opened from (if any). */
export function registerOverlayFocusOwner(
  owner: HTMLElement,
  parent?: () => HTMLElement | null
): void {
  if (parent) {
    overlayParents.set(owner, parent)
  } else {
    overlayParents.delete(owner)
  }
  exitGenerations.delete(owner)
}

/** Records that the window was hidden; closes that straddle it must not pull focus back. */
export function markOverlayWindowHidden(): void {
  hideGeneration += 1
}

/** An overlay that closed while animations were suppressed (window hidden). */
export function markOverlayExitInterrupted(owner: Element): void {
  exitGenerations.set(owner, 'interrupted')
}

/** Remembers which window-visibility generation an overlay closed in. Radix dispatches its
 *  unmount autofocus on a timer, after the owner has left the document. */
export function recordOverlayFocusScopeCleanup(owner: HTMLElement): void {
  if (!exitGenerations.has(owner)) {
    exitGenerations.set(owner, hideGeneration)
  }
}

/** `onCloseAutoFocus` for the primitives: skips Radix's return to the trigger when another
 *  surface claimed focus while the window was hidden, then runs the caller's handler. */
export function handleOverlayCloseAutoFocus(event: Event, handler?: FocusEventHandler): void {
  const owner = event.target
  if (owner instanceof HTMLElement) {
    const generation = exitGenerations.get(owner)
    exitGenerations.delete(owner)
    const { activeElement, body, documentElement } = owner.ownerDocument
    if (
      generation !== undefined &&
      generation !== hideGeneration &&
      activeElement?.isConnected &&
      activeElement !== body &&
      activeElement !== documentElement &&
      !overlayFocusContains(owner, activeElement)
    ) {
      event.preventDefault()
    }
  }
  handler?.(event)
}

// Orca marks hides from its window manager; Nexum's webview reports them as document visibility.
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      markOverlayWindowHidden()
    }
  })
}
