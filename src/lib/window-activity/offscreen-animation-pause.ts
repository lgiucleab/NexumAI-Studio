/**
 * Marks animated elements while they are outside the viewport so CSS can pause their endless
 * animations (a running CSS animation makes the compositor redraw every frame even off screen).
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
// Running CSS animations make the compositor tick every refresh even when scrolled out of view or clipped.
export const OFFSCREEN_ANIMATION_ATTRIBUTE = 'data-animation-offscreen'

let observer: IntersectionObserver | null = null
let observedCount = 0
// Entries can arrive after unobserve; only registered targets are marked.
const attributeByTarget = new Map<Element, string>()

/** The shared IntersectionObserver, created on first use (null where the platform has none). */
function getObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver !== 'function') {
    return null
  }
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const attribute = attributeByTarget.get(entry.target)
      if (attribute !== undefined) {
        const offscreen = !entry.isIntersecting
        if (entry.target.hasAttribute(attribute) !== offscreen) {
          entry.target.toggleAttribute(attribute, offscreen)
        }
      }
    }
  })
  return observer
}

/** Toggles `attribute` on `element` while it is off screen; returns the stop function. */
function observe(element: Element | null, attribute: string): () => void {
  const shared = getObserver()
  if (element === null || shared === null) {
    return () => {}
  }
  attributeByTarget.set(element, attribute)
  shared.observe(element)
  observedCount++
  return () => {
    shared.unobserve(element)
    attributeByTarget.delete(element)
    element.removeAttribute(attribute)
    observedCount--
    if (observedCount === 0) {
      shared.disconnect()
      observer = null
    }
  }
}

/** Ref callback: marks the element while it is outside the viewport so CSS can stop its animation. */
export function observeOffscreenAnimation(element: Element | null): () => void {
  return observe(element, OFFSCREEN_ANIMATION_ATTRIBUTE)
}
