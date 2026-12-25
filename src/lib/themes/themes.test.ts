/** Tests for theme plugins: what their colors do to the page, and what is refused. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { ThemePlugin } from '../api'
import { terminalTheme } from '../terminal/colors'
import { applyTheme, onThemeChange, setTheme, xtermTheme } from '../theme'
import { contrast, isHardToRead, overridable } from './page-colors'
import { addAppThemes, pickAppTheme, removeAppTheme, usable, useAppThemes } from './store'

const plugin = (colors: Record<string, string> = {}): ThemePlugin => ({
  name: 'Solarized',
  author: 'ana',
  source: 'https://github.com/ana/solarized',
  themes: [
    {
      name: 'Solarized Dark',
      mode: 'dark',
      colors: { background: '#002b36', foreground: '#EEE8D5', primary: '#268bd2', ...colors },
      code: [
        { scopes: ['comment'], color: '#586e75' },
        { scopes: ['keyword'], color: '#859900' },
        { scopes: ['keyword.control'], color: '#cb4b16' },
        { scopes: ['string'], color: '#2aa198' }
      ],
      terminal: { red: '#dc322f' }
    }
  ]
})
const page = (name: string) => document.documentElement.style.getPropertyValue(name)

beforeEach(() => {
  localStorage.clear()
  useAppThemes.setState({ themes: [], dark: '', light: '' })
  setTheme('dark')
})

test('an added theme colors the page, the code and the terminals, and goes with its removal', () => {
  const heard = vi.fn()
  const stop = onThemeChange(heard)
  addAppThemes(usable(plugin()))
  expect(heard).toHaveBeenCalledWith('dark')
  expect(page('--background')).toBe('#002b36')
  expect(page('--foreground')).toBe('#eee8d5')
  expect(page('--accent')).toBe('#268bd2')
  expect(page('--code-keyword')).toBe('#859900')
  expect(page('--code-keyword-control')).toBe('#cb4b16')
  // A rule for `string` is for every kind of string; what no rule names is plain text.
  expect(page('--code-string')).toBe('#2aa198')
  expect(page('--code-type')).toBe('#eee8d5')
  expect(terminalTheme('dark')).toMatchObject({ background: '#002b36', red: '#dc322f' })
  // It is a dark theme: the light interface keeps the app's own colors.
  setTheme('light')
  expect(page('--background')).toBe('')
  expect(terminalTheme('light')).toBe(xtermTheme('light'))
  setTheme('dark')
  const { id } = useAppThemes.getState().themes[0]!
  pickAppTheme('dark', '')
  expect(page('--code-keyword')).toBe('')
  pickAppTheme('dark', id)
  removeAppTheme(id)
  expect(page('--background')).toBe('')
  expect(JSON.parse(localStorage.getItem('nexum.appThemes')!)).toEqual({
    themes: [],
    dark: '',
    light: ''
  })
  stop()
})

test('text that could not be read is not taken from a theme', () => {
  expect(usable(plugin({ foreground: '#003040' }))).toEqual([])
  addAppThemes(usable(plugin({ 'muted-foreground': '#00303a', 'primary-foreground': '#268bd3' })))
  expect(contrast(page('--muted'), '#002b36')).toBeGreaterThan(4)
  expect(page('--accent-foreground')).toBe('#0a0a0a')
})

test('saved themes that are not only colors are not used', async () => {
  const [good] = usable(plugin())
  const bad = { ...good!, id: 'bad', colors: { ...good!.colors, card: 'url(https://x.y)' } }
  localStorage.setItem(
    'nexum.appThemes',
    JSON.stringify({ themes: [good, bad, null, { id: 1 }], dark: 'bad', light: good!.id })
  )
  vi.resetModules()
  const fresh = await import('./store')
  const state = fresh.useAppThemes.getState()
  expect(state.themes.map((t) => t.id)).toEqual([good!.id])
  // Neither one that is gone nor a dark theme for the light interface.
  expect([state.dark, state.light]).toEqual(['', ''])
  applyTheme()
})

test('a highlighter color gives way to the most exact variable', () => {
  expect(overridable('keyword.control', '#fff')).toBe(
    'var(--code-keyword-control, var(--code-keyword, #fff))'
  )
  expect(overridable('punctuation.bracket.jsx', '#fff')).toBe('var(--code-punctuation, #fff)')
  expect(overridable('hint', '#fff')).toBe('#fff')
})

test('a theme whose small text is too weak for its surfaces is told apart', () => {
  const clear = { background: '#000000', foreground: '#ffffff', 'muted-foreground': '#bbbbbb' }
  expect(isHardToRead(clear)).toBe(false)
  // 3.4 to 1: drawn as the theme says, but under what small text needs.
  expect(isHardToRead({ ...clear, 'muted-foreground': '#666666' })).toBe(true)
  // Fine on the background, not on the card.
  expect(isHardToRead({ ...clear, card: '#555555' })).toBe(true)
})
