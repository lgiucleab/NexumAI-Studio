/**
 * The interface theme: dark (the default), light, or matching the system. The
 * choice stays on this device (localStorage, not synced). CSS switches on
 * `<html data-theme>`; the terminal and the code editor, which draw their own
 * colors, listen with `onThemeChange`. A theme plugin's colors (lib/themes) go on top.
 */
import { useSyncExternalStore } from 'react'
import { track } from './telemetry'
import { addAppThemes, paintPage, useAppThemes, useContrast, type AppTheme } from './themes/store'

/** What the user picked. */
export type ThemePref = 'dark' | 'light' | 'system'
/** What is shown. */
export type Theme = 'dark' | 'light'

const STORAGE_KEY = 'nexum.theme'
const listeners = new Set<(theme: Theme) => void>()
let watching: MediaQueryList | null = null

/** The saved choice; dark when nothing was picked. */
export function themePref(): ThemePref {
  const saved = localStorage.getItem(STORAGE_KEY)
  return saved === 'light' || saved === 'system' ? saved : 'dark'
}

/** The theme shown now. */
export function currentTheme(): Theme {
  const pref = themePref()
  if (pref !== 'system') {
    return pref
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

/** Applies the saved choice to the page and tells listeners. Run once at start-up. */
export function applyTheme() {
  const theme = currentTheme()
  document.documentElement.dataset.theme = theme
  paintPage(theme)
  listeners.forEach((l) => l(theme))
  // Only "Match system" follows the system's changes while the app runs.
  watching?.removeEventListener('change', applyTheme)
  watching = null
  if (themePref() === 'system') {
    watching = window.matchMedia('(prefers-color-scheme: light)')
    watching.addEventListener('change', applyTheme)
  }
}

// Another theme plugin's colors for the same interface.
useAppThemes.subscribe(applyTheme)
useContrast.subscribe(applyTheme)

/** Saves and applies a choice. */
export function setTheme(pref: ThemePref) {
  localStorage.setItem(STORAGE_KEY, pref)
  applyTheme()
  track({ event: 'setting_changed', properties: { setting: 'theme', value: pref } })
}

/** Adds themes and shows them: ones only for the other interface switch to it. */
export function showAppThemes(themes: AppTheme[]) {
  addAppThemes(themes)
  if (!themes.some((theme) => theme.mode === currentTheme())) {
    setTheme(themes[0]!.mode)
  }
}

/** Calls `fn` with each new theme; returns the unsubscribe. */
export function onThemeChange(fn: (theme: Theme) => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** The saved choice, re-rendering when it changes (for the settings menu). */
export function useThemePref(): ThemePref {
  return useSyncExternalStore(onThemeChange, themePref)
}

/** The theme shown now, re-rendering when it changes. */
export function useTheme(): Theme {
  return useSyncExternalStore(onThemeChange, currentTheme)
}

/** Nexum's own terminal colors (lib/terminal/colors has the user's choice). */
const XTERM_THEMES = {
  light: {
    background: '#fafafa',
    foreground: '#27272a',
    cursor: '#5f5f68',
    selectionBackground: '#d4d4d8'
  },
  dark: { background: '#0b0b0c', foreground: '#d4d4d8', cursor: '#9a9aa2' }
} satisfies Record<Theme, Record<string, string>>

/** Nexum's own terminal colors for a theme; the same object each time. */
export const xtermTheme = (
  theme: Theme
): { background: string; foreground: string } & Record<string, string> => XTERM_THEMES[theme]
