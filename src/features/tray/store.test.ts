/** Tests for the icon beside the clock: when it shows, what its menu holds and does. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { MenuNode } from '../../lib/api'

const sent: { menu: MenuNode[] | null; dot: boolean }[] = []
const shown: string[] = []
let login = false
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  traySet: async (menu: MenuNode[] | null, dot: boolean) => void sent.push({ menu, dot }),
  loginStart: async () => login,
  loginStartSet: async (on: boolean) => void (login = on),
  windowShow: async (label: string) => void shown.push(label)
}))
vi.mock('../../lib/ipc', () => ({ listenTo: async () => () => {} }))

const { default: en } = await import('../../i18n/en.json')
await import('../../i18n')
const { useApp } = await import('../../stores/app')
const { runTray, setKeep, setLogin, startTray, useTray } = await import('./store')

const labels = (menu?: MenuNode[] | null) =>
  menu?.map((n) => (n.kind === 'item' ? n.label : n.kind)) ?? null
const chat = { id: 'c1', title: 'Fix the login bug' }

beforeEach(() => {
  localStorage.clear()
  sent.length = shown.length = 0
  login = false
  useTray.setState({ keep: false, login: false })
  useApp.setState({ sessions: { p: [chat as never] }, titles: {}, events: {} })
})

test('there is no icon until one of the switches is on, and it goes with them', async () => {
  const stop = startTray()
  await Promise.resolve()
  expect(sent).toEqual([])
  setKeep(true)
  expect(localStorage.getItem('nexum.tray')).toBe('on')
  expect(labels(sent[0].menu)).toEqual([
    en.sidebar.newSession,
    en.tray.open,
    'separator',
    en.tray.quit
  ])
  setKeep(false)
  expect(sent[1].menu).toBeNull()
  await setLogin(true)
  expect(login).toBe(true)
  expect(sent[2].menu).not.toBeNull()
  stop()
})

test('a chat that waits is in the menu, with the dot, once', () => {
  setKeep(true)
  const stop = startTray()
  useApp.setState({ titles: { 'cli:c1': 'permission' } })
  useApp.setState({ activeProject: 'p' })
  expect(sent).toHaveLength(2)
  expect(sent[1].dot).toBe(true)
  expect(labels(sent[1].menu)?.slice(0, 3)).toEqual([en.tray.waiting, chat.title, 'separator'])
  stop()
})

test('an item brings the window back and does its work; another menu’s is left alone', async () => {
  const open = vi.fn(async () => {})
  useApp.setState({ open, activeProject: 'p', detachDraft: () => {} })
  await runTray('settings')
  expect(shown).toEqual([])
  await runTray('tray:chat:c1')
  await runTray('tray:new')
  await runTray('tray:open')
  expect(shown).toEqual(['main', 'main', 'main'])
  expect(open.mock.calls).toEqual([
    [{ kind: 'session', id: 'c1', view: 'chat' }],
    [{ kind: 'draft', projectId: 'p' }]
  ])
})
