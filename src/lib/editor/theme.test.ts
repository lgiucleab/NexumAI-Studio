/** Tests for Monaco's Nexum theme: built on Dark+/Light+, coloured from the app's tokens. */
import { expect, test } from 'vitest'
import { nexumTheme } from './theme'

const dark: Record<string, string> = {
  '--background': '#191919',
  '--foreground': '#faf9f5',
  '--faint': '#99978e',
  '--border': '#3d3b3a',
  '--default': '#3a3a37',
  '--background-secondary': '#272625'
}

test('dark builds on vs-dark and takes the panel colours from the tokens', () => {
  const theme = nexumTheme('dark', (name) => dark[name] ?? '')
  expect(theme.base).toBe('vs-dark')
  expect(theme.inherit).toBe(true)
  expect(theme.colors['editor.background']).toBe('#191919')
  expect(theme.colors['editor.foreground']).toBe('#faf9f5')
  expect(theme.colors['editorLineNumber.foreground']).toBe('#99978e')
  expect(theme.colors['editorLineNumber.activeForeground']).toBe('#faf9f5')
  expect(theme.colors['editor.lineHighlightBackground']).toBe('#272625')
})

test('light builds on vs', () => {
  expect(nexumTheme('light', () => '#ffffff').base).toBe('vs')
})

test('a token the page lacks is left to the base theme instead of breaking it', () => {
  const theme = nexumTheme('dark', () => '')
  expect(theme.colors).toEqual({})
})

test('three-digit and rgb() tokens become the hex Monaco needs', () => {
  const theme = nexumTheme('dark', (name) =>
    name === '--background' ? ' #fff ' : name === '--border' ? 'rgb(61, 59, 58)' : ''
  )
  expect(theme.colors['editor.background']).toBe('#ffffff')
  expect(theme.colors['editorWidget.border']).toBe('#3d3b3a')
})
