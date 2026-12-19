// Tests for the UI zoom: Orca's levels, saving on this device, and the zoom shortcuts.
import { beforeEach, expect, test, vi } from 'vitest'

const sent: number[] = []
vi.mock('./api', () => ({ uiSetZoom: async (level: number) => void sent.push(level) }))
vi.mock('./platform', () => ({ isMac: true, modLabel: '⌘' }))
const { applyZoom, setZoom, zoomKey, zoomLevel, zoomPercent } = await import('./zoom')
const { chatAppearance } = await import('./chat-appearance')

beforeEach(() => {
  localStorage.clear()
  sent.length = 0
})

/** A keydown event as the window would get it, from `target` (the body by default). */
function key(k: string, mods: Partial<KeyboardEventInit> = { metaKey: true }, target?: Element) {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods })
  Object.defineProperty(e, 'target', { value: target ?? document.body })
  return e
}

test("Orca's levels: ×1.2 a level, from 58% to 249%", () => {
  expect([zoomPercent(-3), zoomPercent(0), zoomPercent(0.5), zoomPercent(5)]).toEqual([
    58, 100, 110, 249
  ])
})

test('a level is clamped, saved on this device and sent to the window', () => {
  setZoom(9)
  expect(zoomLevel()).toBe(5)
  expect(sent).toEqual([5])
  setZoom(-0.5)
  expect(localStorage.getItem('nexum.uiZoom')).toBe('-0.5')
})

test('start-up applies a saved level, and only when it is not 100%', () => {
  applyZoom()
  expect(sent).toEqual([])
  localStorage.setItem('nexum.uiZoom', '1.5')
  applyZoom()
  expect(sent).toEqual([1.5])
  localStorage.setItem('nexum.uiZoom', 'nonsense')
  expect(zoomLevel()).toBe(0)
})

test('⌘ = and ⌘ + zoom in, ⌘ − out, ⌘ 0 resets; plain keys and terminals are left alone', () => {
  expect(zoomKey(key('='))).toBe(true)
  expect(zoomKey(key('+', { metaKey: true, shiftKey: true }))).toBe(true)
  expect(zoomLevel()).toBe(1)
  expect(zoomKey(key('-'))).toBe(true)
  expect(zoomLevel()).toBe(0.5)
  expect(zoomKey(key('0'))).toBe(true)
  expect(zoomLevel()).toBe(0)
  expect(zoomKey(key('=', {}))).toBe(false)
  expect(zoomKey(key('=', { ctrlKey: true }))).toBe(false)
  const term = document.createElement('div')
  term.className = 'xterm'
  const inner = term.appendChild(document.createElement('textarea'))
  document.body.append(term)
  expect(zoomKey(key('=', { metaKey: true }, inner))).toBe(false)
  expect(zoomLevel()).toBe(0)
  term.remove()
})

test('inside a chat the keys step the chat text size instead (Orca)', () => {
  const chat = document.createElement('div')
  chat.dataset.chatRoot = ''
  const box = chat.appendChild(document.createElement('textarea'))
  document.body.append(chat)
  expect(zoomKey(key('=', { metaKey: true }, box))).toBe(true)
  expect(chatAppearance().fontSize).toBe(14)
  expect(zoomLevel()).toBe(0)
  zoomKey(key('0', { metaKey: true }, box))
  expect(chatAppearance().fontSize).toBe(13)
  chat.remove()
})
