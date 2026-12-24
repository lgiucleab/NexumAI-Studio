/**
 * Guards the fonts (spec step 2.21): Geist for the interface, Orca's mono stack
 * (plus Linux fallbacks) for code, Orca's sizes, and no trace of the fonts they
 * replaced (Instrument Sans, JetBrains Mono).
 */
/// <reference types="node" />
import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import en from './i18n/en.json'

/** Vitest blanks CSS imports, so the files are read directly (tests run from the repo root). */
const css = readFileSync('src/index.css', 'utf8')
const main = readFileSync('src/main.tsx', 'utf8')
const mobile = readFileSync('src/mobile/main.tsx', 'utf8')
const pkg = readFileSync('package.json', 'utf8')
// Read as text: importing them would load Monaco and xterm.
const editor = readFileSync('src/components/editor/CodeEditor.tsx', 'utf8')
const terminal = readFileSync('src/components/Terminal.tsx', 'utf8')

/** Collapses whitespace so a value wrapped over lines still matches. */
const flat = (s: string) => s.replace(/\s+/g, ' ')

const MONO =
  "'SF Mono', SFMono-Regular, 'Cascadia Mono', 'Cascadia Code', Menlo, Consolas, 'Liberation Mono', 'DejaVu Sans Mono', ui-monospace, 'Microsoft YaHei', 'Meiryo', 'Malgun Gothic', monospace"

test('the interface uses Geist and code uses Orca’s mono stack', () => {
  expect(flat(css)).toContain(
    "--app-font-family: 'Geist', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;"
  )
  expect(flat(css)).toContain('--font-sans: var(--app-font-family);')
  expect(flat(css)).toContain(`--font-mono: ${MONO};`)
  expect(css).toContain("font-family: 'Geist';")
  expect(css).toContain("url('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2')")
  // The terminal and the editor read the same token, so they follow the stack above.
  expect(terminal).toContain("fontFamily: readToken('--font-mono')")
  expect(editor).toContain("fontFamily: readToken('--font-mono')")
})

test('sizes follow Orca: 13 px interface, 12 px / 1.5 code, its settings text tokens (page title 20 px)', () => {
  expect(css).toMatch(/body \{[^}]*font-size: 13px;/)
  expect(editor).toMatch(/fontSize: 12,\s+lineHeight: 18,/)
  expect(css).toContain('--text-settings-detail: 0.8125rem;')
  expect(css).toContain('--text-settings-detail--line-height: 1.35;')
  expect(css).toContain('--text-settings-heading: 1.25rem;')
  expect(css).toContain('--text-settings-heading--line-height: 1.4;')
  const rows = readFileSync('src/features/settings/rows.tsx', 'utf8')
  const window = readFileSync('src/features/settings/SettingsWindow.tsx', 'utf8')
  expect(rows).toContain('text-settings-detail text-muted-foreground')
  expect(window).toContain('text-settings-heading font-semibold')
})

test('the interface has six text sizes: 11, 12, 13, 14, 15 and 20 px', () => {
  // Tailwind's own names land on the same six; `text-xs` is 12, `text-sm` 14 and `text-xl` 20.
  expect(css).toContain('--text-base: 15px;')
  expect(css).toContain('--text-lg: 15px;')
  expect(css).toContain('--text-2xl: 20px;')
  /** Titles and codes made to be seen from afar, and the phone's page (16 px fields stop its zoom). */
  const large = /src\/mobile\/|SignInScreen|EmailSignIn|JoinOrRecover|SetupRecovery|ApproveDevice/
  const odd = globSync('src/**/*.{ts,tsx}')
    .filter((f) => !f.includes('.test.') && !large.test(f.replaceAll('\\', '/')))
    .flatMap((f) =>
      (readFileSync(f, 'utf8').match(/text-\[[\d.]+(px|rem)\]/g) ?? []).map((c) => `${f}: ${c}`)
    )
    .filter((use) => !/\[(11|12|13|14|15|20)px\]/.test(use))
  expect(odd).toEqual([])
})

test('the replaced fonts are gone and Geist is credited', () => {
  for (const text of [css, main, mobile, pkg, editor, terminal]) {
    expect(text).not.toMatch(/Instrument Sans|instrument-sans|JetBrains|jetbrains-mono/)
  }
  expect(en.settings.about.geist).toContain('Geist')
  expect(en.settings.about.geist).toContain('SIL Open Font License')
})
