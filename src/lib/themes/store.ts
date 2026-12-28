/**
 * The themes added from plugins (Phase 4 §6.7.4), and which one the dark and the light interface
 * use. A theme is colors only: applying one sets the page's color variables, which the chats, the
 * diffs and the code follow by themselves. Kept on this device.
 */
import { create } from 'zustand'
import type { PluginTheme, ThemePlugin } from '../api'
import { BUILT_IN, themeOf, weakest, type Five } from './five'
import { codeColors, isReadable, mix, pageColors } from './page-colors'

/** An added theme, with every color as `#rrggbb`. */
export type AppTheme = {
  id: string
  name: string
  /** Where it came from: the address or the folder. */
  source: string
  mode: PluginTheme['mode']
  colors: Record<string, string>
  code: PluginTheme['code']
  terminal: Record<string, string>
}

/** The themes, and which one each interface uses ('' = the app's own). */
type State = { themes: AppTheme[]; dark: string; light: string }

const KEY = 'nexum.appThemes'
const HEX = /^#[0-9a-f]{6}$/

/** Any CSS color as `#rrggbb`, or null for what the browser can't draw. See-through ones are
 * drawn over `under`. */
function toHex(color: string, under: string): string | null {
  const plain = color.toLowerCase()
  if (HEX.test(plain)) {
    return plain
  }
  if (!CSS.supports('color', color)) {
    return null
  }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const draw = canvas.getContext('2d')
  if (!draw) {
    return null
  }
  for (const layer of [under, color]) {
    draw.fillStyle = layer
    draw.fillRect(0, 0, 1, 1)
  }
  const [r, g, b] = draw.getImageData(0, 0, 1, 1).data
  return `#${[r!, g!, b!].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/** The colors that can be drawn, as `#rrggbb` over the theme's background. */
function drawable(colors: Record<string, string>, under: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(colors).flatMap(([name, color]) => {
      const hex = toHex(color, under)
      return hex ? [[name, hex]] : []
    })
  )
}

/** The plugin's themes that can be used: their text can be read. */
export function usable(plugin: ThemePlugin): AppTheme[] {
  return plugin.themes.flatMap((theme) => {
    const under = toHex(
      theme.colors.background ?? '',
      theme.mode === 'light' ? '#ffffff' : '#000000'
    )
    const colors = under ? drawable(theme.colors, under) : {}
    if (!under || !isReadable(colors)) {
      return []
    }
    const code = theme.code.flatMap(({ scopes, color }) => {
      const hex = toHex(color, under)
      return hex ? [{ scopes, color: hex }] : []
    })
    return [
      {
        id: `${plugin.source}:${theme.mode}:${theme.name}`,
        name: theme.name,
        source: plugin.source,
        mode: theme.mode,
        colors,
        code,
        terminal: {
          background: colors.background!,
          foreground: colors.foreground!,
          cursor: colors.foreground!,
          ...drawable(theme.terminal, under)
        }
      }
    ]
  })
}

/** Whether every value of an object is a plain color. */
const allHex = (v: unknown): boolean =>
  !!v &&
  typeof v === 'object' &&
  Object.values(v).every((c) => typeof c === 'string' && HEX.test(c))

/** What was saved; anything of another shape counts as not saved. */
function saved(): State {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const list: AppTheme[] = Array.isArray(v?.themes) ? v.themes : []
    const themes = list.filter(
      (t) =>
        typeof t?.id === 'string' &&
        typeof t.name === 'string' &&
        typeof t.source === 'string' &&
        allHex(t.colors) &&
        allHex(t.terminal) &&
        isReadable(t.colors) &&
        Array.isArray(t.code) &&
        t.code.every((r) => Array.isArray(r?.scopes) && HEX.test(r.color))
    )
    const pick = (mode: 'dark' | 'light') =>
      [...BUILT_IN, ...themes].find((t) => t.id === v[mode] && t.mode === mode)?.id ?? ''
    return { themes, dark: pick('dark'), light: pick('light') }
  } catch {
    return { themes: [], dark: '', light: '' }
  }
}

/** The themes and choices, with the hook to read them. */
export const useAppThemes = create<State>()(() => saved())

/** Changes the state and keeps it. */
function save(change: Partial<State>) {
  useAppThemes.setState(change)
  localStorage.setItem(KEY, JSON.stringify(useAppThemes.getState()))
}

/** Keeps the themes and uses the first for each interface; one added before is replaced. */
export function addAppThemes(added: AppTheme[]) {
  const ids = new Set(added.map((t) => t.id))
  const { themes, dark, light } = useAppThemes.getState()
  const first = (mode: 'dark' | 'light') => added.find((t) => t.mode === mode)?.id
  save({
    themes: [...themes.filter((t) => !ids.has(t.id)), ...added],
    dark: first('dark') ?? dark,
    light: first('light') ?? light
  })
}

/** Uses a theme ('' = the app's own) while the interface is dark or light. */
export function pickAppTheme(mode: 'dark' | 'light', id: string) {
  save({ [mode]: id })
}

/** Forgets a theme; where it was used, the app's own is again. */
export function removeAppTheme(id: string) {
  const { themes, dark, light } = useAppThemes.getState()
  save({
    themes: themes.filter((t) => t.id !== id),
    dark: dark === id ? '' : dark,
    light: light === id ? '' : light
  })
}

/** The theme used while the interface is dark or light; undefined for the app's own. */
export const usedTheme = (state: State, mode: 'dark' | 'light') =>
  [...BUILT_IN, ...state.themes].find((t) => t.id === state[mode])

/** The id of the user's own theme for the dark or the light interface. */
export const mineId = (mode: 'dark' | 'light') => `mine:${mode}`

/**
 * Makes the user's own theme of these colors and uses it. False: its text couldn't be read, so
 * nothing changed. The first time it takes the code's and the terminals' colors of the one in use.
 */
export function setMine(mode: 'dark' | 'light', name: string, colors: Five): boolean {
  if (weakest(colors, 'text') < 4) {
    return false
  }
  const state = useAppThemes.getState()
  const from = state.themes.find((t) => t.id === mineId(mode)) ?? usedTheme(state, mode)
  const theme = themeOf(mineId(mode), name, mode, colors)
  addAppThemes([
    { ...theme, code: from?.code ?? [], terminal: { ...from?.terminal, ...theme.terminal } }
  ])
  return true
}

/** A theme as the file `theme_file_read` and `theme_plugin_read` know. */
export const themeFile = (theme: AppTheme) =>
  JSON.stringify(
    {
      name: theme.name,
      contributes: {
        themes: [
          {
            title: theme.name,
            base: theme.mode,
            tokens: theme.colors,
            tokenColors: theme.code.map(({ scopes, color }) => ({
              scope: scopes,
              settings: { foreground: color }
            })),
            terminal: theme.terminal
          }
        ]
      }
    },
    null,
    2
  )

const CONTRAST = 'nexum.contrast'
/** The middle of the contrast setting: every color as the theme has it. */
export const PLAIN = 50

/** How strong quiet text and lines are, 0 to 100. */
export const useContrast = create<number>()(() => {
  const v = Number(localStorage.getItem(CONTRAST) ?? PLAIN)
  return v >= 0 && v <= 100 ? v : PLAIN
})

/** Sets and keeps the contrast. */
export function setContrast(value: number) {
  localStorage.setItem(CONTRAST, String(value))
  useContrast.setState(value, true)
}

/** The quiet text and the lines of the page as it is now, stronger or softer. */
function withContrast(): Record<string, string> {
  const by = useContrast.getState() - PLAIN
  if (by === 0) {
    return {}
  }
  const css = getComputedStyle(document.documentElement)
  const read = (name: string) => css.getPropertyValue(name).trim()
  const toward = read(by > 0 ? '--foreground' : '--background')
  const words = ['--muted', '--faint', '--field-placeholder'].flatMap((name) => {
    const own = toHex(read(name), read('--background'))
    // Softer goes less far, so it can still be read.
    return own ? [[name, mix(own, toward, by > 0 ? by * 1.2 : by * -0.5)]] : []
  })
  const lines = ['--border', '--separator', '--input'].flatMap((name) => {
    const [over, share] = by > 0 ? ['var(--foreground)', by * 0.5] : ['transparent', by * -1.2]
    return read(name) ? [[name, `color-mix(in srgb, ${over} ${share}%, ${read(name)})`]] : []
  })
  return Object.fromEntries([...words, ...lines])
}

let painted: string[] = []

/** Sets the page's color variables for the theme in use, and takes back those of the last one. */
export function paintPage(mode: 'dark' | 'light') {
  const { style } = document.documentElement
  painted.forEach((name) => style.removeProperty(name))
  const theme = usedTheme(useAppThemes.getState(), mode)
  const all = theme
    ? { ...pageColors(theme.colors), ...codeColors(theme.code, theme.colors.foreground!) }
    : {}
  const set = (colors: Record<string, string>) =>
    Object.entries(colors).forEach(([name, color]) => style.setProperty(name, color))
  set(all)
  const quiet = withContrast()
  set(quiet)
  painted = Object.keys({ ...all, ...quiet })
}
