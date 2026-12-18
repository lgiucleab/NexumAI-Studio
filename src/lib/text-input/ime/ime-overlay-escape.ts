/**
 * Escape handling for overlays that ignores the Escape an input method uses to cancel composition.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { isImeOwnedKeyboardEvent } from './ime-composition-keyboard-event'

/** Overlay dismissal runs in document capture, before a text field can stop propagation. */
export function handleImeOverlayEscape(
  event: KeyboardEvent,
  onEscapeKeyDown?: (event: KeyboardEvent) => void
): void {
  if (isImeOwnedKeyboardEvent(event)) {
    event.preventDefault()
    return
  }
  onEscapeKeyDown?.(event)
}
