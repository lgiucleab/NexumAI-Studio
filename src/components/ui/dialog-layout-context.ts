/**
 * Layout facts a dialog shares with its header, footer, title and description.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { createContext, useContext } from 'react'

/** The unified dialog widths: confirmation, form, list and review. */
export type UnifiedDialogSize = 'confirm' | 'form' | 'list' | 'review'

/** What a dialog tells its parts about its layout. */
export type DialogLayout = {
  /** The dialog uses one of the unified sizes, so its parts use the unified type scale. */
  unified: boolean
  /** Work is running; the dialog cannot be dismissed. */
  busy: boolean
  /** The dialog reserves top-right space for its close button (stable across busy changes). */
  hasCloseButton: boolean
}

/** The enclosing dialog's layout. */
export const DialogLayoutContext = createContext<DialogLayout>({
  unified: false,
  busy: false,
  hasCloseButton: false
})

/** The enclosing dialog's layout (defaults outside a dialog). */
export function useDialogLayout(): DialogLayout {
  return useContext(DialogLayoutContext)
}

/** Whether `size` is one of the unified sizes. */
export function isUnifiedDialogSize(size: string | undefined): size is UnifiedDialogSize {
  return size === 'confirm' || size === 'form' || size === 'list' || size === 'review'
}
