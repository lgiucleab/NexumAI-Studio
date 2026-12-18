/**
 * Tells keyboard events an input method (IME: Pinyin, Kotoeri, Hangul, dead keys) owns apart
 * from the user's own keys, so Enter that confirms a candidate does not submit or close anything.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'

/** The fields of a keyboard event (React or native) that reveal IME composition. */
type ImeKeyboardEvent = {
  isComposing?: boolean
  keyCode?: number
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}

/** True when the IME, rather than the app, owns a keyboard event. Generic so synthetic, native, and
 * gesture events each pass their own richer shape. */
export function isImeOwnedKeyboardEvent<KeyEvent extends ImeKeyboardEvent>(
  event: KeyEvent
): boolean {
  return (
    event.isComposing === true ||
    event.keyCode === 229 ||
    event.nativeEvent?.isComposing === true ||
    event.nativeEvent?.keyCode === 229
  )
}

/** True when `code` is the physical Enter key or unknown, as IMEs report for processed keys. */
export function isEnterOrUnknownCode(code: string | undefined): boolean {
  return !code || code === 'Unidentified' || code === 'Enter' || code === 'NumpadEnter'
}

/** A keyboard event as the Enter-ownership check reads it. */
type ImeEnterGestureEvent = Pick<ReactKeyboardEvent, 'key' | 'keyCode' | 'nativeEvent'> & {
  code?: string
}

/** Enter belongs to the IME only while it composes. The bare Enter that can follow compositionend
 * from the same keypress (Hangul, Vietnamese) is the user's own Enter; candidate IMEs send none. */
export function useImeEnterGestureOwnership(): {
  isComposing: () => boolean
  ownsKeyDown: (event: ImeEnterGestureEvent) => boolean
  reset: () => void
  setComposing: (active: boolean) => void
} {
  const composingRef = useRef(false)

  return useMemo(
    () => ({
      isComposing: () => composingRef.current,
      ownsKeyDown: (event: ImeEnterGestureEvent): boolean =>
        (event.key === 'Enter' || (event.key === 'Process' && isEnterOrUnknownCode(event.code))) &&
        (composingRef.current || isImeOwnedKeyboardEvent(event)),
      reset: () => {
        composingRef.current = false
      },
      setComposing: (active: boolean) => {
        composingRef.current = active
      }
    }),
    []
  )
}
