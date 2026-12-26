/** Tests for the terminals' colors: choosing, importing again, removing and hearing changes. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { TerminalTheme } from '../api'
import { xtermTheme } from '../theme'

/** A found theme. */
const found = (name: string, colors: Record<string, string> = {}): TerminalTheme => ({
  name,
  source: 'ghostty',
  colors: { background: '#1e1e2e', foreground: '#cdd6f4', ...colors }
})

beforeEach(() => {
  localStorage.clear()
  vi.resetModules()
})
const load = () => import('./colors')

test('each of dark and light has its own theme, kept for the next start', async () => {
  const c = await load()
  c.addTerminalThemes([found('Mocha')])
  c.pickTerminalTheme('dark', 'ghostty:Mocha')
  expect(c.terminalTheme('dark')).toMatchObject({ background: '#1e1e2e' })
  expect(c.terminalTheme('light')).toEqual(xtermTheme('light'))
  vi.resetModules()
  const again = await load()
  expect(again.terminalTheme('dark')).toMatchObject({ foreground: '#cdd6f4' })
})

test('importing a theme again replaces it; only real colors are kept', async () => {
  const c = await load()
  c.addTerminalThemes([found('Mocha'), found('Latte')])
  c.addTerminalThemes([found('Mocha', { red: '#ff0000', blue: 'url(x)', font: '#000000' })])
  const { themes } = c.useTerminalColors.getState()
  expect(themes.map((t) => t.id)).toEqual(['ghostty:Mocha', 'ghostty:Latte'])
  expect(themes[0].colors).toEqual({
    background: '#1e1e2e',
    foreground: '#cdd6f4',
    red: '#ff0000'
  })
})

test('removing the theme in use goes back to the default', async () => {
  const c = await load()
  c.addTerminalThemes([found('Mocha')])
  c.pickTerminalTheme('dark', 'ghostty:Mocha')
  c.removeTerminalTheme('ghostty:Mocha')
  expect(c.useTerminalColors.getState()).toEqual({ themes: [], dark: '', light: '' })
  expect(c.terminalTheme('dark')).toEqual(xtermTheme('dark'))
})

test('saved nonsense counts as nothing saved', async () => {
  for (const bad of ['{', '[]', '{"themes":[{"id":1}],"dark":5}', '{"themes":{}}']) {
    localStorage.setItem('nexum.terminalColors', bad)
    vi.resetModules()
    expect((await load()).terminalTheme('dark')).toEqual(xtermTheme('dark'))
  }
})
