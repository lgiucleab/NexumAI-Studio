/**
 * A theme said in five colors: the ones that come with the app, and the user's own. Everything
 * else is worked out from them (page-colors.ts).
 */
import type { AppTheme } from './store'
import { contrast } from './page-colors'

/** The five colors, in the order Settings shows them. */
export const FIVE = ['background', 'panels', 'text', 'quiet', 'accent'] as const
export type Five = Record<(typeof FIVE)[number], string>

/** The app's own (index.css), where the user's theme starts from. */
export const OWN: Record<AppTheme['mode'], Five> = {
  dark: {
    background: '#0c0b0a',
    panels: '#191817',
    text: '#f0f0f0',
    quiet: '#acacac',
    accent: '#2dd8d3'
  },
  light: {
    background: '#ffffff',
    panels: '#fafafa',
    text: '#0a0a0a',
    quiet: '#696969',
    accent: '#0b7471'
  }
}

/** The theme with these colors. */
export const themeOf = (id: string, name: string, mode: AppTheme['mode'], c: Five): AppTheme => ({
  id,
  name,
  source: '',
  mode,
  colors: {
    background: c.background,
    card: c.panels,
    sidebar: c.panels,
    popover: c.panels,
    foreground: c.text,
    'muted-foreground': c.quiet,
    primary: c.accent,
    ring: c.accent
  },
  code: [],
  terminal: { background: c.background, foreground: c.text, cursor: c.text }
})

/** The five colors of a theme, or the app's own. */
export function fiveOf(theme: AppTheme | undefined, mode: AppTheme['mode']): Five {
  const c = theme?.colors ?? {}
  return {
    background: c.background ?? OWN[mode].background,
    panels: c.card ?? c.sidebar ?? c.background ?? OWN[mode].panels,
    text: c.foreground ?? OWN[mode].text,
    quiet: c['muted-foreground'] ?? OWN[mode].quiet,
    accent: c.primary ?? c.ring ?? OWN[mode].accent
  }
}

/** The least contrast these texts have with what they are on. */
export const weakest = (c: Five, ...texts: ('text' | 'quiet')[]) =>
  Math.min(...texts.flatMap((t) => [contrast(c[t], c.background), contrast(c[t], c.panels)]))

/** The themes that come with the app. */
export const BUILT_IN: AppTheme[] = [
  themeOf('graphite', 'Graphite', 'dark', {
    background: '#131417',
    panels: '#1d1f23',
    text: '#eceef2',
    quiet: '#a9aeb8',
    accent: '#8ab4f8'
  }),
  themeOf('forest', 'Forest', 'dark', {
    background: '#0e130f',
    panels: '#18201b',
    text: '#eaf0ea',
    quiet: '#a5b3a8',
    accent: '#86c994'
  }),
  themeOf('paper', 'Paper', 'light', {
    background: '#fbf8f1',
    panels: '#f6f1e7',
    text: '#2a241c',
    quiet: '#6b6154',
    accent: '#8a5a2b'
  })
]
