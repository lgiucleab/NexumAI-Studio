/**
 * Guards the theme tokens: no code may still use a pre-redesign colour name, the stylesheet
 * carries Orca's colours (dark warmed ~2%, light as is) on Nexum's tokens with Nexum's teal as the
 * one accent, every listed text pair meets WCAG AA, and no serif is left.
 */
/// <reference types="node" />
import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'

/** Vitest blanks CSS imports, so the stylesheet is read directly (tests run from the repo root). */
const css = readFileSync('src/index.css', 'utf8')

/** Every ts/tsx file's text by path, test files excluded; the stylesheet is added below. */
const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

// `panel` is a current token again (sidebar and composer), so only `panel2` stays banned.
const OLD_UTILITY =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|to|divide|placeholder|decoration|accent|shadow)-(?:panel2|line2?|amber(?:-bg)?|on-amber|dim|ink)\b/
// `bg-bg` and `text-text` are the old background and text colours.
const OLD_PLAIN = /\b(?:bg-bg|text-text|text-bg|border-bg|ring-text)\b/
const OLD_VAR = /--color-(?:bg|panel2|line2?|text|dim|amber(?:-bg)?|on-amber|ink)\b(?!-)/

test('no old theme token remains', () => {
  const hits: string[] = []
  for (const [file, text] of Object.entries({ ...sources, '/src/index.css': css })) {
    for (const re of [OLD_UTILITY, OLD_PLAIN, OLD_VAR]) {
      const m = re.exec(text)
      if (m) {
        hits.push(`${file}: ${m[0]}`)
      }
    }
  }
  expect(hits).toEqual([])
})

/** Every custom property declared in the blocks whose selector is exactly `selector`. */
function blocks(selector: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // The selector is what follows the last comment or statement before the brace.
    const sel = m[1]
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')
      .pop()!
      .trim()
    // Quote style is the formatter's choice: [data-theme="dark"] equals [data-theme='dark'].
    if (sel.replaceAll('"', "'") !== selector.replaceAll('"', "'")) {
      continue
    }
    for (const d of m[2].matchAll(/--([\w-]+):\s*([^;]+);/g)) {
      out[d[1]] = d[2].trim()
    }
  }
  return out
}

const darkDecl = {
  ...blocks('@theme'),
  ...blocks(':root'),
  ...blocks(':root,\n:root[data-theme="dark"]')
}
// The light theme overrides only some values; the rest are the dark ones.
const lightDecl = { ...darkDecl, ...blocks(':root[data-theme="light"]') }

/** A token's value (`name` with or without its `color-` prefix) with `var()` references followed. */
function resolve(decl: Record<string, string>, name: string, raw = false): string {
  // A `var(--x)` reference names the property exactly; a token name may drop its `color-`.
  const value = raw ? decl[name] : (decl[`color-${name}`] ?? decl[name])
  if (value === undefined) {
    throw new Error(`missing --${name}`)
  }
  const ref = /^var\(--([\w-]+)\)$/.exec(value)
  return ref ? resolve(decl, ref[1], true) : value.toLowerCase()
}

type Rgba = [number, number, number, number]

/** Parses `#rrggbb` or `rgba(r, g, b, a)`. */
function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)
  if (hex) {
    const n = Number.parseInt(hex[1], 16)
    return [n >> 16, (n >> 8) & 255, n & 255, 1]
  }
  const rgba = /^rgba\(([^)]+)\)$/.exec(color)
  if (!rgba) {
    throw new Error(`cannot parse ${color}`)
  }
  const [r, g, b, a] = rgba[1].split(',').map(Number)
  return [r, g, b, a]
}

/** `top` composited over the opaque `under`. */
function over([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba {
  return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1]
}

/** WCAG relative luminance. */
function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG contrast of text `fg` on `bg`; translucent colours sit on the theme background. */
function contrast(decl: Record<string, string>, fg: string, bg: string): number {
  const base = parse(resolve(decl, 'background'))
  const back = over(parse(resolve(decl, bg)), base)
  const front = over(parse(resolve(decl, fg)), back)
  const [hi, lo] = [luminance(front), luminance(back)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const themes = { dark: darkDecl, light: lightDecl }

test('primary is monochrome', () => {
  for (const decl of Object.values(themes)) {
    expect(resolve(decl, 'primary')).toBe(resolve(decl, 'foreground'))
    expect(resolve(decl, 'primary-foreground')).toBe(resolve(decl, 'background'))
  }
})

test('the accent stays subtle: soft accent surfaces (secondary buttons, chips) use white text', () => {
  for (const decl of Object.values(themes)) {
    expect(resolve(decl, 'accent-soft-foreground')).toBe(resolve(decl, 'foreground'))
    expect(resolve(decl, 'accent-soft')).toBe(resolve(decl, 'default'))
  }
})

test("attention is NexumAI's Signal Teal, with readable text on it", () => {
  expect(resolve(darkDecl, 'attention')).toBe('#2dd8d3')
  expect(resolve(lightDecl, 'attention')).toBe('#0b7471')
  for (const decl of Object.values(themes)) {
    expect(resolve(decl, 'ring')).toBe(resolve(decl, 'attention'))
    // Button text on the accent: dark text on bright teal, white on the light theme's deep teal.
    expect(contrast(decl, 'theme-accent-foreground', 'attention')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(decl, 'attention-text', 'background')).toBeGreaterThanOrEqual(4.5)
  }
})

test('no violet remains', () => {
  const hits = Object.entries({ ...sources, '/src/index.css': css })
    .filter(([, text]) => /8654fb|6219f3/i.test(text))
    .map(([file]) => file)
  expect(hits).toEqual([])
})

test('contrast meets AA', () => {
  const pairs: [string, string, number][] = [
    ['foreground', 'background', 4.5],
    ['muted-foreground', 'background', 4.5],
    ['muted-foreground', 'surface', 4.5],
    ['attention-text', 'background', 4.5],
    ['foreground', 'secondary', 4.5],
    ['primary-foreground', 'primary', 4.5],
    ['faint', 'background', 3],
    ['attention', 'background', 3],
    ['green', 'background', 4.5],
    ['green', 'background-secondary', 4.5],
    ['red', 'background', 3],
    ['caution', 'background', 4.5],
    ['warn-text', 'warn-bg', 4.5],
    ['faint', 'background-secondary', 3],
    ['muted-foreground', 'background-secondary', 4.5],
    ['faint', 'default', 3],
    ['attention-text', 'attention-soft', 4.5],
    // Small words on every surface they sit on, chips included.
    ...['faint', 'green', 'red', 'warning', 'danger', 'caution', 'success'].flatMap((fg) =>
      ['background', 'background-secondary', 'default'].map((bg): [string, string, number] => [
        fg,
        bg,
        4.5
      ])
    )
  ]
  const fails: string[] = []
  for (const [theme, decl] of Object.entries(themes)) {
    for (const [fg, bg, min] of pairs) {
      const ratio = contrast(decl, fg, bg)
      if (ratio < min) {
        fails.push(`${theme} ${fg}/${bg}: ${ratio.toFixed(2)} < ${min}`)
      }
    }
  }
  expect(fails).toEqual([])
})

test('no serif', () => {
  const signin = readFileSync('src/features/signin/SignInScreen.tsx', 'utf8')
  expect(signin).not.toMatch(/serif/)
  // Strip the allowed `sans-serif` fallbacks; any `serif` left is a serif family.
  expect(css.replace(/(?:ui-)?sans-serif/g, '')).not.toMatch(/serif/)
})

test("the dark theme is Orca's dark, its surfaces warmed ~2% (spec 4.2, owner's pick B)", () => {
  const want = {
    background: '#0c0b0a',
    // Orca's card, popover and sidebar: the shell frame, cards, menus and Settings.
    'background-secondary': '#191817',
    surface: '#191817',
    overlay: '#191817',
    panel: '#191817',
    // Orca's secondary and muted.
    default: '#272625',
    'surface-secondary': '#272625',
    'panel-field': '#272625',
    // Orca's accent.
    'surface-tertiary': '#3f3d3b',
    'panel-button': '#3f3d3b',
    foreground: '#f0f0f0',
    'muted-foreground': '#acacac',
    // Borders and inputs keep Orca's white alpha.
    border: 'rgba(255, 255, 255, 0.07)',
    separator: 'rgba(255, 255, 255, 0.07)',
    input: 'rgba(255, 255, 255, 0.15)',
    'theme-accent-foreground': '#0a0a0a'
  }
  expect(Object.fromEntries(Object.keys(want).map((k) => [k, resolve(darkDecl, k)]))).toEqual(want)
})

test("the light theme is Orca's light", () => {
  const want = {
    background: '#ffffff',
    'background-secondary': '#fafafa',
    surface: '#ffffff',
    overlay: '#ffffff',
    panel: '#ffffff',
    default: '#f5f5f5',
    'surface-secondary': '#f5f5f5',
    'panel-field': '#f5f5f5',
    'surface-tertiary': '#f5f5f5',
    foreground: '#0a0a0a',
    'muted-foreground': '#696969',
    border: '#e5e5e5',
    separator: '#e5e5e5',
    input: '#e5e5e5',
    'theme-accent-foreground': '#ffffff'
  }
  expect(Object.fromEntries(Object.keys(want).map((k) => [k, resolve(lightDecl, k)]))).toEqual(want)
})

test("status colours are Orca's, the light ones deep enough to read as words", () => {
  expect([
    resolve(darkDecl, 'warning'),
    resolve(darkDecl, 'success'),
    resolve(darkDecl, 'danger')
  ]).toEqual(['#eab308', '#86efac', '#ff6568'])
  expect([
    resolve(lightDecl, 'warning'),
    resolve(lightDecl, 'success'),
    resolve(lightDecl, 'danger')
  ]).toEqual(['#92600a', '#147638', '#b50010'])
})

test('text on every status fill clears AA (dark red takes dark ink, as Orca)', () => {
  const fails: string[] = []
  for (const [name, decl] of Object.entries(themes)) {
    for (const k of ['danger', 'success', 'warning']) {
      const ratio = contrast(decl, `${k}-foreground`, k)
      if (ratio < 4.5) {
        fails.push(`${name} ${k}: ${ratio.toFixed(2)}`)
      }
    }
  }
  expect(fails).toEqual([])
})

test('Settings keeps its panel tokens, scoped to the Settings window', () => {
  expect(css).toMatch(/--color-panel: var\(--panel\)/)
  // Fields take the field colour, outline and secondary buttons fill.
  expect(css).toMatch(/\.settings-panel\s*\{[^}]*--field-background: var\(--panel-field\)/)
  expect(css).toMatch(
    /\.settings-panel \[data-slot='button'\]:is\(\[data-variant='outline'\][^{]*\{[^}]*background-color: var\(--panel-button\)/
  )
})

test('body, muted and faint text meet WCAG AA (4.5:1) on every background they sit on', () => {
  const fails: string[] = []
  for (const [name, decl] of Object.entries(themes)) {
    for (const fg of ['foreground', 'muted-foreground', 'faint']) {
      for (const bg of [
        'background',
        'background-secondary',
        'surface',
        'surface-secondary',
        'panel',
        'panel-field'
      ]) {
        const ratio = contrast(decl, fg, bg)
        if (ratio < 4.5) {
          fails.push(`${name} ${fg}/${bg}: ${ratio.toFixed(2)}`)
        }
      }
    }
  }
  expect(fails).toEqual([])
})

test('every focusable control has a keyboard focus ring unless it draws its own', () => {
  // Zero specificity (:where), so a component's own focus style still wins.
  expect(css).toMatch(/:where\(\s*button[^{]*\):focus-visible\s*\{[^}]*outline:/)
})
