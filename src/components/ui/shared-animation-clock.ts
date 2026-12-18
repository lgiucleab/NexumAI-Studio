/**
 * Keeps every loading spinner on one shared animation clock, so they step on the same frames
 * instead of each one forcing its own redraws.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type React from 'react'

// Shared keyframes for every stepped spinner (index.css); one clock keeps their steps on the same frames.
const SPINNER_ANIMATION_NAME = 'agent-spinner-rotate'

// Read playing animations together before changing any start times, which invalidate styles.
const pendingByDocument = new WeakMap<Document, { started: Set<Animation>; names: Set<string> }>()

/** Moves every animation started this frame onto the document clock (start time 0). */
function flushDocumentAnimations(doc: Document): void {
  const batch = pendingByDocument.get(doc)
  if (!batch) {
    return
  }
  pendingByDocument.delete(doc)
  if (batch.names.size > 0 && typeof doc.getAnimations === 'function') {
    for (const animation of doc.getAnimations()) {
      if (
        'animationName' in animation &&
        typeof animation.animationName === 'string' &&
        batch.names.has(animation.animationName)
      ) {
        batch.started.add(animation)
      }
    }
  }
  const toAnchor = Array.from(batch.started).filter(
    (animation) => animation.playState === 'running' && animation.startTime !== 0
  )
  for (const animation of toAnchor) {
    animation.startTime = 0
  }
}

/** Queues an animation (or every animation of a name) to be anchored on the next frame. */
function scheduleDocumentAnchor(doc: Document, name: string, started: Animation | null): void {
  const existing = pendingByDocument.get(doc)
  const batch = existing ?? { started: new Set<Animation>(), names: new Set<string>() }
  if (started) {
    batch.started.add(started)
  } else {
    batch.names.add(name)
  }
  if (existing) {
    return
  }
  pendingByDocument.set(doc, batch)
  const schedule = doc.defaultView?.requestAnimationFrame
  if (typeof schedule === 'function') {
    schedule(() => flushDocumentAnimations(doc))
  } else {
    queueMicrotask(() => flushDocumentAnimations(doc))
  }
}

/** The animation an animationstart event started (Chromium exposes it; element.getAnimations()
 *  would walk every running animation). */
function startedAnimation(event: React.AnimationEvent<HTMLElement>): Animation | null {
  const native = event.nativeEvent
  return 'animation' in native && native.animation instanceof Animation ? native.animation : null
}

/** Anchors the animation that just started to the shared clock. */
function anchorToDocumentClock(event: React.AnimationEvent<HTMLElement>, name: string): void {
  if (event.animationName !== name) {
    return
  }
  const el = event.target
  if (!(el instanceof Element)) {
    return
  }
  const doc = el.ownerDocument
  if (typeof doc.getAnimations === 'function') {
    scheduleDocumentAnchor(doc, name, startedAnimation(event))
    return
  }
  // Fallback for test stubs that only mock element.getAnimations().
  if (typeof el.getAnimations !== 'function') {
    return
  }
  for (const animation of el.getAnimations()) {
    if (
      'animationName' in animation &&
      animation.animationName === name &&
      animation.startTime !== 0
    ) {
      animation.startTime = 0
    }
  }
}

/** `onAnimationStart` for spinners: joins the shared spinner clock. */
export function handleSpinnerAnimationStart(event: React.AnimationEvent<HTMLElement>): void {
  anchorToDocumentClock(event, SPINNER_ANIMATION_NAME)
}
