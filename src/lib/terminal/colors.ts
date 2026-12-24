/**
 * The colors every terminal is drawn with (Settings → Appearance, spec 6.3.5): one theme for the
 * dark interface and one for the light, each Nexum's own or one imported from Ghostty, Warp or a
 * file. Kept on this device.
 */
import { create } from 'zustand'
import type { TerminalTheme, ThemeSource } from '../api'
import { currentTheme, onThemeChange, useTheme, xtermTheme, type Theme } from '../theme'
import { usedTheme, useAppThemes } from '../themes/store'

/** The palette's sixteen colors in order, as xterm.js names them. */
export const ANSI = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite'
] as const
const NAMES = [
  'background',
  'foreground',
  'cursor',
  'cursorAccent',
  'selectionBackground',
  'selectionForeground',
  ...ANSI
] as const

/** A theme's colors: the background and the text always, the rest as xterm.js draws it if missing. */
export type TerminalColors = Record<string, string> & { background: string; foreground: string }

/** An imported theme. */
export type SavedTheme = {
  id: string
  name: string
  source: ThemeSource
  colors: Record<string, string>
}

/** The imported themes, and which one each interface uses ('' = Nexum's own). */
type State = { themes: SavedTheme[]; dark: string; light: string }

const KEY = 'nexum.terminalColors'

/** Only known names with real colors; null without a background and a text color. */
function clean(colors: unknown): Record<string, string> | null {
  const from = (colors ?? {}) as Record<string, unknown>
  const good = NAMES.flatMap((n) => {
    const v = from[n]
    return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? [[n, v]] : []
  })
  const all: Record<string, string> = Object.fromEntries(good)
  return all.background && all.foreground ? all : null
}

/** What was saved; anything of another shape counts as not saved. */
function saved(): State {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const list: SavedTheme[] = Array.isArray(v?.themes) ? v.themes : []
    const themes = list.flatMap((t) => {
      const colors = clean(t?.colors)
      return colors && typeof t.id === 'string' && typeof t.name === 'string'
        ? [{ ...t, colors }]
        : []
    })
    const pick = (id: unknown) => themes.find((t) => t.id === id)?.id ?? ''
    return { themes, dark: pick(v?.dark), light: pick(v?.light) }
  } catch {
    return { themes: [], dark: '', light: '' }
  }
}

/** The themes and choices, with the hook to read them. */
export const useTerminalColors = create<State>()(() => saved())

/** Changes the state and keeps it. */
function save(change: Partial<State>) {
  useTerminalColors.setState(change)
  localStorage.setItem(KEY, JSON.stringify(useTerminalColors.getState()))
}

/** Keeps imported themes; one of the same name from the same place is replaced. */
export function addTerminalThemes(found: TerminalTheme[]) {
  const themes = [...useTerminalColors.getState().themes]
  for (const { name, source, colors } of found) {
    const good = clean(colors)
    if (!good) {
      continue
    }
    const theme = { id: `${source}:${name}`, name, source, colors: good }
    const at = themes.findIndex((t) => t.id === theme.id)
    themes.splice(at === -1 ? themes.length : at, 1, theme)
  }
  save({ themes })
}

/** Uses a theme ('' = Nexum's own) while the interface is dark or light. */
export function pickTerminalTheme(when: Theme, id: string) {
  save({ [when]: id })
}

/** Forgets an imported theme; where it was used, Nexum's own is again. */
export function removeTerminalTheme(id: string) {
  const { themes, dark, light } = useTerminalColors.getState()
  save({
    themes: themes.filter((t) => t.id !== id),
    dark: dark === id ? '' : dark,
    light: light === id ? '' : light
  })
}

/** The colors without a choice: those of the app's theme plugin, else Nexum's own. */
export const defaultTerminalTheme = (theme: Theme) =>
  (usedTheme(useAppThemes.getState(), theme)?.terminal as TerminalColors | undefined) ??
  xtermTheme(theme)

/** The colors `state` gives a terminal in a dark or light interface. */
function colorsIn(state: State, theme: Theme): TerminalColors {
  const own = state.themes.find((t) => t.id === state[theme])
  // `clean` made sure of the background and the text color.
  return (own?.colors as TerminalColors | undefined) ?? defaultTerminalTheme(theme)
}

/** The colors of a terminal in a dark or light interface. */
export const terminalTheme = (theme: Theme) => colorsIn(useTerminalColors.getState(), theme)

/** Calls `fn` with the terminals' colors whenever they change; returns the unsubscribe. */
export function onTerminalTheme(fn: (colors: TerminalColors) => void) {
  const tell = () => fn(terminalTheme(currentTheme()))
  const stops = [onThemeChange(tell), useTerminalColors.subscribe(tell)]
  return () => stops.forEach((stop) => stop())
}

/** The terminals' colors now, re-rendering when they change. */
export function useTerminalTheme(): TerminalColors {
  const theme = useTheme()
  // Drawn again when the app's own theme is another.
  useAppThemes()
  return useTerminalColors((s) => colorsIn(s, theme))
}
