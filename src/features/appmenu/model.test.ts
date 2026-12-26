/** Tests for the app menu's model: Orca's layout per OS, labels from i18n, live checkmarks. */
import { expect, test } from 'vitest'
import i18n from '../../i18n'
import type { MenuNode } from '../../lib/api'
import { accelText } from '../../lib/keyboard/shortcuts'
import { buildMenu } from './model'

const t = i18n.t.bind(i18n)
type Sub = Extract<MenuNode, { kind: 'submenu' }>
const titles = (m: MenuNode[]) => m.map((n) => (n.kind === 'submenu' ? n.label : n.kind))
const sub = (m: MenuNode[], label: string) =>
  m.find((n): n is Sub => n.kind === 'submenu' && n.label === label) as Sub
const ids = (m: MenuNode[]) =>
  m.map((n) => (n.kind === 'item' ? n.id : n.kind === 'native' ? `#${n.role}` : n.kind))

test('macOS: app menu first, Settings with ⌘, and native Hide/Quit; no File menu', () => {
  const m = buildMenu(t, { mac: true, statusBar: true })
  expect(titles(m)).toEqual(['NexumAI Studio', 'Edit', 'View', 'Window', 'Help'])
  expect(ids(sub(m, 'NexumAI Studio').items)).toEqual([
    'about',
    'updates',
    'settings',
    'separator',
    '#services',
    'separator',
    '#hide',
    '#hideOthers',
    '#showAll',
    'separator',
    '#quit',
    'quitAll'
  ])
  expect(sub(m, 'NexumAI Studio').items[2]).toMatchObject({
    label: 'Settings…',
    accel: 'CmdOrCtrl+,'
  })
  expect(ids(sub(m, 'Help').items)).toEqual(['report', 'separator', 'tour', 'start'])
  expect(sub(m, 'Window').window).toBe(true)
})

test('View holds zoom, the Jump palette, full screen and Appearance, whose Show Status Bar follows the bar', () => {
  const view = sub(buildMenu(t, { mac: true, statusBar: false }), 'View').items
  expect(ids(view)).toEqual([
    'zoomReset',
    'zoomIn',
    'zoomOut',
    'separator',
    'jump',
    'quickOpen',
    'separator',
    '#fullscreen',
    'separator',
    'submenu'
  ])
  const look = sub(view, 'Appearance').items
  expect(ids(look)).toEqual(['sidebar', 'rightPanel', 'statusBar'])
  expect(look[2]).toMatchObject({ label: 'Show Status Bar', checked: false })
})

test('Windows and Linux: File with Settings and Exit; Help ends with About and Check for Updates', () => {
  const m = buildMenu(t, { mac: false, statusBar: true })
  expect(titles(m)).toEqual(['File', 'Edit', 'View', 'Window', 'Help'])
  expect(ids(sub(m, 'File').items)).toEqual(['settings', 'separator', '#quit', 'quitAll'])
  expect(sub(m, 'File').items[2]).toMatchObject({ label: 'Exit' })
  expect(ids(sub(m, 'Help').items)).toEqual([
    'report',
    'separator',
    'tour',
    'start',
    'separator',
    'about',
    'updates'
  ])
  expect(ids(sub(m, 'Window').items)).toEqual(['#minimize', '#zoom'])
})

test('shortcuts are written as each OS writes them', () => {
  expect(accelText('CmdOrCtrl+,', true)).toBe('⌘,')
  expect(accelText('CmdOrCtrl+Shift+Z', true)).toBe('⇧⌘Z')
  expect(accelText('CmdOrCtrl+,', false)).toBe('Ctrl+,')
  expect(accelText('CmdOrCtrl+Shift+Z', false)).toBe('Ctrl+Shift+Z')
})

test('macOS: a quit that may have to say something first is an item of its own', () => {
  const m = buildMenu(t, { mac: true, statusBar: true, quitAsks: true })
  expect(sub(m, 'NexumAI Studio').items.at(-2)).toMatchObject({ id: 'quit', accel: 'CmdOrCtrl+Q' })
})
