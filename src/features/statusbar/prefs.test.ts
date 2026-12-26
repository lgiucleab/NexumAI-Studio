/** Tests for the status bar's saved choices: which items show, the usage view, and the whole bar. */
import { beforeEach, expect, test } from 'vitest'
import { BAR_ITEMS, loadBar, setBar, toggleItem, useBar } from './prefs'

beforeEach(() => {
  localStorage.clear()
  useBar.setState(loadBar())
})

test('every item but Resources is on by default, the bar shows, and usage is compact and used', () => {
  expect(useBar.getState()).toMatchObject({
    visible: true,
    items: BAR_ITEMS.filter((id) => id !== 'resources'),
    mode: 'compact',
    show: 'used'
  })
})

test('toggling an item hides it, toggling again brings it back, and it is saved', () => {
  toggleItem('ports')
  expect(useBar.getState().items).not.toContain('ports')
  expect(loadBar().items).not.toContain('ports')
  toggleItem('ports')
  expect(loadBar().items).toContain('ports')
})

test('a broken saved value falls back to the defaults', () => {
  localStorage.setItem('nexum.statusBar', '{nope')
  expect(loadBar().items).toEqual(BAR_ITEMS.filter((id) => id !== 'resources'))
})

test('other choices are saved too', () => {
  setBar({ visible: false, mode: 'detailed', show: 'left' })
  expect(loadBar()).toMatchObject({ visible: false, mode: 'detailed', show: 'left' })
})

test('items newer than the saved list show; hidden ones stay hidden', () => {
  localStorage.setItem('nexum.statusBar', JSON.stringify({ items: ['claude', 'sync'] }))
  const { items } = loadBar()
  expect(items).toContain('cursor')
  expect(items).not.toContain('codex')
  expect(items).not.toContain('resources')
  useBar.setState(loadBar())
  toggleItem('cursor')
  expect(loadBar().items).not.toContain('cursor')
})
