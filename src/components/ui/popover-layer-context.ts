/**
 * Tells overlays opened from inside a popover to stack above it.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { createContext, useContext } from 'react'

/** True inside popover content: overlays opened from there must stack over the popover (z-[60]). */
export const PopoverLayerContext = createContext(false)

/** Whether this component renders inside popover content. */
export function useInsidePopover(): boolean {
  return useContext(PopoverLayerContext)
}
