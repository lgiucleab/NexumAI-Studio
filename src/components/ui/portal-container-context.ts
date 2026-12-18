/**
 * Lets a subtree choose where overlays portal to (the default is <body>).
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { createContext, useContext } from 'react'

/** The element overlays below portal into (undefined: the default, <body>). */
export const PortalContainerContext = createContext<HTMLElement | null | undefined>(undefined)

/** The portal container: the given one if any, else the inherited one. */
export function usePortalContainer(portalContainer?: HTMLElement | null) {
  const inheritedContainer = useContext(PortalContainerContext)
  return portalContainer === undefined ? inheritedContainer : portalContainer
}
