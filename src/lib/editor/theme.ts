/**
 * Monaco's "nexum" theme (spec step 2.9): VS Code's Dark+ or Light+ token colours, with the
 * editor's surfaces (background, gutter, current line, selection, widgets) taken from the app's
 * design tokens so the editor blends into the panel it sits in.
 */
import type { editor } from 'monaco-editor'
import type { Theme } from '../theme'
import { CODE_PARTS, codeVariable } from '../themes/page-colors'

/** Monaco colour ids and the app token each one takes. */
const FROM_TOKENS: [string, string][] = [
  ['editor.background', '--background'],
  ['editor.foreground', '--foreground'],
  ['editorGutter.background', '--background'],
  ['editorLineNumber.foreground', '--faint'],
  ['editorLineNumber.activeForeground', '--foreground'],
  ['editor.lineHighlightBackground', '--background-secondary'],
  ['editor.lineHighlightBorder', '--background-secondary'],
  ['editorWidget.background', '--background-secondary'],
  ['editorWidget.border', '--border'],
  ['editor.inactiveSelectionBackground', '--default'],
  ['menu.background', '--overlay'],
  ['menu.foreground', '--foreground'],
  ['menu.border', '--border'],
  ['menu.separatorBackground', '--border'],
  ['menu.selectionBackground', '--default'],
  ['menu.selectionForeground', '--foreground'],
  ['quickInput.background', '--overlay'],
  ['quickInputList.focusBackground', '--default'],
  ['quickInputList.focusForeground', '--foreground'],
  ['scrollbar.shadow', '--background']
]

/**
 * Monaco only takes `#rrggbb` (or `#rrggbbaa`); tokens may be written `#rgb` or `rgb()`.
 * Anything else gives null, which leaves that colour to the base theme.
 */
function toHex(value: string): string | null {
  const v = value.trim()
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) {
    return v.toLowerCase()
  }
  if (/^#[0-9a-f]{3}$/i.test(v)) {
    return `#${Array.from(v.slice(1))
      .map((c) => c + c)
      .join('')}`.toLowerCase()
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(v)
  return rgb
    ? `#${rgb
        .slice(1, 4)
        .map((n) => Number(n).toString(16).padStart(2, '0'))
        .join('')}`
    : null
}

/** The theme for `theme`, reading each token with `read` (a CSS variable's value, or ''). */
export function nexumTheme(
  theme: Theme,
  read: (name: string) => string
): editor.IStandaloneThemeData {
  // Monaco's light green and red brackets are under WCAG AA on white.
  const colors: Record<string, string> =
    theme === 'light'
      ? {
          'editorBracketHighlight.foreground2': '#267326',
          'editorBracketHighlight.unexpectedBracket.foreground': '#c70012'
        }
      : {}
  for (const [id, token] of FROM_TOKENS) {
    const hex = toHex(read(token))
    if (hex) {
      colors[id] = hex
    }
  }
  // A theme plugin's code colors, when one sets them.
  const rules = CODE_PARTS.flatMap(([part, , tokens]) => {
    const hex = toHex(read(codeVariable(part)))
    return hex ? tokens.map((token) => ({ token, foreground: hex.slice(1) })) : []
  })
  return { base: theme === 'light' ? 'vs' : 'vs-dark', inherit: true, rules, colors }
}

/** Reads a design token from the page as it is now (after `<html data-theme>` changed). */
export function readToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name)
}
