/**
 * What a theme plugin's colors mean for the page: each of the app's color variables is taken from
 * the theme or worked out from its background and text, and text that couldn't be read is not used.
 * The names on the right are Orca's tokens, which the plugins are written with.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { PluginTheme } from '../api'

/** The least contrast text may have with what it is on. */
const READABLE = 3

/** The red, green and blue of `#rrggbb` (what follows is left out). */
const channels = (hex: string) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

/** `percent` of `over` on `under`. */
export function mix(under: string, over: string, percent: number): string {
  const top = channels(over)
  const all = channels(under).map((v, i) => Math.round(v + ((top[i]! - v) * percent) / 100))
  return `#${all.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/** WCAG's relative luminance, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** How far apart two colors are, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

/** Whether the theme's text can be read on its background. */
export const isReadable = (colors: Record<string, string>) =>
  !!colors.background && !!colors.foreground && contrast(colors.background, colors.foreground) >= 4

/** The page's color variables for a theme; its colors are `#rrggbb` by now. */
export function pageColors(colors: Record<string, string>): Record<string, string> {
  const bg = colors.background!
  const fg = colors.foreground!
  /** The first of these the theme has, else its text mixed into its background. */
  const take = (percent: number, ...names: string[]) =>
    names.map((n) => colors[n]).find(Boolean) ?? mix(bg, fg, percent)
  /** The same for text: one that can't be read gives way to the mixed one. */
  const text = (percent: number, ...names: string[]) =>
    names.map((n) => colors[n]).find((c) => c && contrast(c, bg) >= READABLE) ??
    mix(bg, fg, percent)

  const card = take(5, 'card')
  const hover = take(12, 'accent', 'secondary')
  const raised = take(18, 'secondary', 'muted')
  const border = take(14, 'border')
  const muted = text(70, 'muted-foreground')
  const page: Record<string, string> = {
    '--background': bg,
    '--background-secondary': take(5, 'sidebar', 'card'),
    '--foreground': fg,
    '--surface': card,
    '--surface-secondary': hover,
    '--surface-tertiary': raised,
    '--overlay': take(7, 'popover', 'card'),
    '--default': hover,
    '--muted': muted,
    '--faint': muted,
    '--field-placeholder': muted,
    '--border': border,
    '--separator': border,
    '--input': take(20, 'input', 'border'),
    '--field-background': card,
    '--panel': card,
    '--panel-field': hover,
    '--panel-button': raised,
    '--primary-soft': mix(bg, fg, 8),
    '--link': text(100, 'text-link', 'ring', 'primary')
  }
  const accent = colors.primary ?? colors.ring
  if (accent) {
    const on = colors['primary-foreground']
    page['--accent'] = accent
    page['--accent-foreground'] =
      on && contrast(on, accent) >= READABLE
        ? on
        : contrast('#ffffff', accent) >= contrast('#0a0a0a', accent)
          ? '#ffffff'
          : '#0a0a0a'
    page['--focus'] = colors.ring ?? accent
    page['--attention-soft'] = mix(bg, accent, 13)
    page['--attention-text'] = text(100, 'ring', 'primary')
  }
  for (const [name, ...from] of [
    ['--green', 'git-decoration-added', 'diff-added'],
    ['--red', 'git-decoration-deleted', 'diff-removed']
  ] as const) {
    const own = from.map((n) => colors[n]).find((c) => c && contrast(c, bg) >= READABLE)
    if (own) {
      page[name] = own
    }
  }
  return page
}

/** Whether some of the page's words would be under WCAG AA's 4.5 to 1 in this theme. */
export function isHardToRead(colors: Record<string, string>): boolean {
  const page = pageColors(colors)
  return ['--foreground', '--muted', '--link', '--green', '--red'].some((words) =>
    ['--background', '--background-secondary', '--surface'].some(
      (under) => page[words] && contrast(page[words], page[under]!) < 4.5
    )
  )
}

/**
 * The parts of code that get a color: the highlighter's name for each, TextMate's names for it
 * (the first a theme colors is used), and Monaco's.
 */
export const CODE_PARTS: [part: string, scopes: string[], monaco: string[]][] = [
  ['comment', ['comment'], ['comment']],
  ['string', ['string.quoted'], ['string', 'string.value.json', 'attribute.value']],
  ['string.escape', ['constant.character.escape', 'string.quoted'], ['string.escape']],
  ['string.regex', ['string.regexp'], ['regexp']],
  ['number', ['constant.numeric'], ['number']],
  ['boolean', ['constant.language'], ['keyword.json']],
  ['constant', ['constant.other', 'variable.other.constant'], ['constant']],
  ['keyword', ['keyword', 'storage.type'], ['keyword']],
  ['keyword.control', ['keyword.control'], ['keyword.flow']],
  ['keyword.import', ['keyword.control.import'], []],
  ['operator', ['keyword.operator'], ['operator']],
  ['function', ['entity.name.function', 'support.function'], []],
  ['constructor', ['entity.name.function'], []],
  ['type', ['entity.name.type', 'support.type', 'support.class'], ['type']],
  ['enum', ['entity.name.type'], []],
  ['namespace', ['entity.name.namespace', 'entity.name.type'], []],
  ['variable', ['variable.other', 'variable'], ['variable']],
  ['variable.parameter', ['variable.parameter'], ['variable.parameter']],
  ['variable.special', ['variable.language'], ['variable.predefined']],
  ['variant', ['constant.other', 'variable.other.constant'], []],
  ['label', ['entity.name.label'], []],
  [
    'property',
    ['variable.other.property', 'support.type.property-name'],
    ['string.key.json', 'key']
  ],
  ['tag', ['entity.name.tag'], ['tag']],
  ['tag.component.jsx', ['support.class.component', 'entity.name.tag'], []],
  ['selector', ['entity.other.attribute-name', 'entity.name.tag'], []],
  ['attribute', ['entity.other.attribute-name'], ['attribute.name']],
  ['punctuation', ['punctuation.separator'], ['delimiter']],
  ['title', ['markup.heading'], []],
  ['preproc', ['meta.preprocessor', 'keyword'], []],
  ['text.literal', ['markup.inline.raw', 'string.quoted'], []]
]
const PARTS = new Set(CODE_PARTS.map(([part]) => part))

/** How the variables with the code's colors start, and what follows for a part. */
export const CODE_PREFIX = '--code-'
export const codeName = (part: string) => part.replaceAll('.', '-')
/** The variable that holds a code part's color. */
export const codeVariable = (part: string) => CODE_PREFIX + codeName(part)

/** The code variables for a theme's rules; none when it leaves code as it is. */
export function codeColors(rules: PluginTheme['code'], text: string): Record<string, string> {
  if (rules.length === 0) {
    return {}
  }
  /** The color of the rule that names `scope` most exactly, the last one winning, as in VS Code. */
  const find = (scope: string) => {
    let best = { length: 0, color: undefined as string | undefined }
    for (const { scopes, color } of rules) {
      for (const s of scopes) {
        if ((scope === s || scope.startsWith(`${s}.`)) && s.length >= best.length) {
          best = { length: s.length, color }
        }
      }
    }
    return best.color
  }
  return Object.fromEntries(
    CODE_PARTS.map(([part, scopes]) => [codeVariable(part), scopes.map(find).find(Boolean) ?? text])
  )
}

/** A highlighter's color for `part` that a theme plugin's takes the place of. */
export function overridable(part: string, color: string): string {
  const words = part.split('.')
  // From the widest name in, so the most exact variable ends up outermost.
  return words.reduce((inner, _, i) => {
    const name = words.slice(0, i + 1).join('.')
    return PARTS.has(name) ? `var(${codeVariable(name)}, ${inner})` : inner
  }, color)
}
