/**
 * The code highlighter's themes, made to follow the app: default-coloured text takes the app's own
 * foreground (Orca's chat themes), and every colour gives way to a theme plugin's. The highlighter
 * takes no CSS variable as a colour, but has palettes: each colour is a name, drawn as
 * `var(--code-<name>, <default>)`.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { Theme } from '@pierre/highlights/core'
import { CODE_PREFIX, codeName, overridable } from './page-colors'

/** `theme` with a plugin's colours over its own, and `text` for what has none. */
export function withPluginColors(theme: Theme, text = theme.style.text ?? 'inherit'): Theme {
  const defaults: Record<string, string> = { foreground: text, background: 'transparent' }
  const syntax = Object.fromEntries(
    Object.entries(theme.style.syntax ?? {}).map(([part, style]) => {
      const { color, ...font } = typeof style === 'string' ? { color: style } : style
      const own = !color || color === theme.style.text ? text : color
      // Without a colour for the part itself, a wider part's is next.
      defaults[codeName(part)] = overridable(part.split('.').slice(0, -1).join('.'), own)
      return [part, { ...font, color: codeName(part) }]
    })
  )
  return {
    ...theme,
    cssVariables: { prefix: CODE_PREFIX, defaults },
    style: {
      ...theme.style,
      text: 'foreground',
      'editor.foreground': 'foreground',
      background: 'background',
      'editor.background': 'background',
      syntax
    }
  }
}

/** The same, with default-coloured text left to the app's foreground. */
export const withAppColors = (theme: Theme) => withPluginColors(theme, 'var(--foreground)')
