/**
 * The chat's appearance, as Orca's Chat UI settings: font family, text and code sizes, line
 * height, width, contrast and "Match terminal interface". Kept on this device (localStorage, not
 * synced) and applied as CSS variables on the page, so every transcript, the composer and the
 * side chat follow it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useSyncExternalStore } from 'react'

/** How wide messages and the message box may grow. */
export type ChatWidth = 'comfortable' | 'wide' | 'full'

/** The chat's appearance; every field always set (see `normalize`). */
export type ChatAppearance = {
  /** A font family name; empty follows the interface font. */
  fontFamily: string
  fontSize: number
  codeFontSize: number
  /** Paragraph line height, as a multiple of the text size. */
  lineHeight: number
  width: ChatWidth
  /** 50 (softer) to 150 (sharper). */
  contrast: number
  /** Take the terminal's font, size and colours. */
  matchTerminal: boolean
}

export const FONT_SIZE = { min: 12, max: 28, default: 13 }
export const CODE_FONT_SIZE = { min: 10, max: 24, default: 12 }
export const LINE_HEIGHT = { min: 1.2, max: 2.2, default: 1.5 }
export const CONTRAST = { min: 50, max: 150, default: 100 }
/** The terminal's text size (Terminal.tsx), which Match terminal interface follows. */
const TERMINAL_FONT_SIZE = 13

const STORAGE_KEY = 'nexum.chatAppearance'
const listeners = new Set<() => void>()

/** A size clamped to `range` and rounded to whole px; the default for a non-number. */
function size(v: unknown, range: { min: number; max: number; default: number }): number {
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(range.max, Math.max(range.min, Math.round(v)))
    : range.default
}

/** Any stored value as a complete, in-range appearance (Orca's normalization). */
export function normalize(value: unknown): ChatAppearance {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const lh =
    typeof v.lineHeight === 'number' && Number.isFinite(v.lineHeight)
      ? Math.min(LINE_HEIGHT.max, Math.max(LINE_HEIGHT.min, Math.round(v.lineHeight * 100) / 100))
      : LINE_HEIGHT.default
  return {
    fontFamily: typeof v.fontFamily === 'string' ? v.fontFamily.trim() : '',
    fontSize: size(v.fontSize, FONT_SIZE),
    codeFontSize: size(v.codeFontSize, CODE_FONT_SIZE),
    lineHeight: lh,
    width: v.width === 'wide' || v.width === 'full' ? v.width : 'comfortable',
    contrast: size(v.contrast, CONTRAST),
    matchTerminal: v.matchTerminal === true
  }
}

/** The saved appearance (the defaults when nothing valid was saved). */
export function chatAppearance(): ChatAppearance {
  try {
    return normalize(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'))
  } catch {
    return normalize(null)
  }
}

/** Body text's share of the foreground over the background, in %: 88 at 100 (Orca's). */
export function contrastMix(contrast: number, light: boolean): number {
  const v = Math.min(CONTRAST.max, Math.max(CONTRAST.min, contrast))
  const lowest = light ? 64 : 56
  return v < 100 ? 88 - ((100 - v) * (88 - lowest)) / 50 : 88 + ((v - 100) * 12) / 50
}

/** The CSS variables for `a` in the light or dark theme. */
export function chatVars(a: ChatAppearance, light: boolean): Record<string, string> {
  const fontSize = a.matchTerminal ? TERMINAL_FONT_SIZE : a.fontSize
  const codeFontSize = a.matchTerminal ? TERMINAL_FONT_SIZE : a.codeFontSize
  // Orca: 20 px at 13 px for the default 1.5, scaling with the text; else size × multiple.
  const lineHeight =
    a.matchTerminal || a.lineHeight === LINE_HEIGHT.default
      ? Math.round((fontSize * 20) / FONT_SIZE.default)
      : Math.round(fontSize * a.lineHeight)
  const family = a.matchTerminal
    ? 'var(--font-mono)'
    : a.fontFamily
      ? `"${a.fontFamily.replaceAll('"', '')}", var(--font-sans)`
      : 'var(--font-sans)'
  return {
    '--chat-font-size': `${fontSize}px`,
    '--chat-code-font-size': `${codeFontSize}px`,
    '--chat-line-height': `${lineHeight}px`,
    '--chat-content-max-width':
      a.width === 'full' ? '100%' : a.width === 'wide' ? '60rem' : '46rem',
    '--chat-font-family': family,
    '--chat-foreground-mix': `${a.matchTerminal ? 100 : contrastMix(a.contrast, light)}%`
  }
}

/** Writes the saved appearance onto the page for the theme shown now. */
export function applyChatAppearance() {
  const root = document.documentElement
  const vars = chatVars(chatAppearance(), root.dataset.theme === 'light')
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value)
  }
}

/** Saves `a`, applies it and tells listeners. */
function save(a: ChatAppearance) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(a))
  applyChatAppearance()
  listeners.forEach((l) => l())
}

/** Changes some settings (each kept in range). */
export function setChatAppearance(patch: Partial<ChatAppearance>) {
  save(normalize({ ...chatAppearance(), ...patch }))
}

/** Restores Orca's defaults. */
export function resetChatAppearance() {
  save(normalize(null))
}

/** The chat text-size keys and menu items: one px larger or smaller, or back to 13. */
export function stepChatFontSize(direction: 'in' | 'out' | 'reset') {
  const { fontSize } = chatAppearance()
  setChatAppearance({
    fontSize: direction === 'reset' ? FONT_SIZE.default : fontSize + (direction === 'in' ? 1 : -1)
  })
}

// The cached snapshot: useSyncExternalStore needs the same object until something changes.
let snapshot: ChatAppearance | null = null
listeners.add(() => (snapshot = null))

/** The saved appearance, re-rendering when it changes. */
export function useChatAppearance(): ChatAppearance {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    () => (snapshot ??= chatAppearance())
  )
}
