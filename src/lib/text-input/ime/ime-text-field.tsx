/**
 * Native <input> and <textarea> that keep input-method (IME) candidate keys away from the
 * field's own key handlers and from form shortcuts that bubble up.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { ComponentProps, HTMLAttributes } from 'react'
import {
  isImeOwnedKeyboardEvent,
  useImeEnterGestureOwnership
} from './ime-composition-keyboard-event'

/** Keeps candidate keys out of field actions and bubbling form shortcuts. */
export function useImeTextFieldProps<T extends HTMLInputElement | HTMLTextAreaElement>(
  props: HTMLAttributes<T>
): HTMLAttributes<T> {
  const ime = useImeEnterGestureOwnership()
  return {
    onKeyDown(event) {
      if (ime.ownsKeyDown(event) || ime.isComposing() || isImeOwnedKeyboardEvent(event)) {
        event.stopPropagation()
        return
      }
      props.onKeyDown?.(event)
    },
    onCompositionStart(event) {
      ime.setComposing(true)
      props.onCompositionStart?.(event)
    },
    onCompositionEnd(event) {
      ime.setComposing(false)
      props.onCompositionEnd?.(event)
    },
    onBlur(event) {
      ime.reset()
      props.onBlur?.(event)
    }
  }
}

/** An <input> whose key handlers ignore IME candidate keys. */
export function ImeInput(props: ComponentProps<'input'>): React.JSX.Element {
  const imeProps = useImeTextFieldProps<HTMLInputElement>(props)
  return <input {...props} {...imeProps} />
}

/** A <textarea> whose key handlers ignore IME candidate keys. */
export function ImeTextarea(props: ComponentProps<'textarea'>): React.JSX.Element {
  const imeProps = useImeTextFieldProps<HTMLTextAreaElement>(props)
  return <textarea {...props} {...imeProps} />
}
