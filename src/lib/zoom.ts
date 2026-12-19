/**
 * The interface zoom (Orca's UI zoom, its density control): levels where one step of 1 scales
 * by 1.2, in half steps from -3 (58%) to 5 (249%). The level stays on this device
 * (localStorage, not synced) and the window applies it through `ui_set_zoom`.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useSyncExternalStore } from 'react'
import { uiSetZoom } from './api'
import { stepChatFontSize } from './chat-appearance'
import { isMac } from './platform'

/** One press of zoom in or out (Orca's UI_ZOOM_STEP). */
export const ZOOM_STEP = 0.5
/** The smallest level, 58%. */
export const ZOOM_MIN = -3
/** The largest level, 249%. */
export const ZOOM_MAX = 5

const STORAGE_KEY = 'nexum.uiZoom'
const listeners = new Set<() => void>()

/** `level` kept within the range; 0 for anything that isn't a finite number. */
function clamp(level: number): number {
  return Number.isFinite(level) ? Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, level)) : 0
}

/** The saved level; 0 (100%) when nothing valid was saved. */
export function zoomLevel(): number {
  const saved = localStorage.getItem(STORAGE_KEY)
  return saved === null ? 0 : clamp(Number(saved))
}

/** A level as the percentage shown (Chromium's ×1.2 per level). */
export function zoomPercent(level: number): number {
  return Math.round(100 * 1.2 ** level)
}

/** Saves `level` (clamped), zooms the window to it and tells listeners. */
export function setZoom(level: number) {
  const next = clamp(level)
  localStorage.setItem(STORAGE_KEY, String(next))
  void uiSetZoom(next).catch(() => {})
  listeners.forEach((l) => l())
}

/** Applies the saved level at start-up; at 100% the window needs nothing. */
export function applyZoom() {
  const level = zoomLevel()
  if (level !== 0) {
    void uiSetZoom(level).catch(() => {})
  }
}

/** The saved level, re-rendering when it changes. */
export function useZoomLevel(): number {
  return useSyncExternalStore((fn) => {
    listeners.add(fn)
    return () => void listeners.delete(fn)
  }, zoomLevel)
}

/**
 * Handles ⌘/Ctrl = or + (in), − (out) and 0 (reset); returns whether `e` was a zoom key. Inside
 * a chat they size its text; not inside a terminal, which keeps the keys (Orca: "when not in a
 * terminal pane").
 */
export function zoomKey(e: KeyboardEvent): boolean {
  const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
  if (!mod || e.altKey) {
    return false
  }
  const step =
    e.key === '=' || e.key === '+'
      ? ZOOM_STEP
      : e.key === '-'
        ? -ZOOM_STEP
        : e.key === '0'
          ? null
          : undefined
  if (step === undefined || (e.target instanceof Element && e.target.closest('.xterm'))) {
    return false
  }
  e.preventDefault()
  // Inside a chat the keys size the chat's text instead (Orca).
  if (e.target instanceof Element && e.target.closest('[data-chat-root]')) {
    stepChatFontSize(step === null ? 'reset' : step > 0 ? 'in' : 'out')
  } else {
    setZoom(step === null ? 0 : zoomLevel() + step)
  }
  return true
}

/** Listens for the zoom keys on the whole window. Run once at start-up. */
export function installZoomKeys() {
  window.addEventListener('keydown', (e) => void zoomKey(e))
}
