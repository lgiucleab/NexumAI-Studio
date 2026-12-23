/** Tests for what a click on a link in a chat or a terminal does. */
import { expect, test } from 'vitest'
import { linkGesture } from './links'

const click = (extra: Partial<MouseEvent> = {}) =>
  ({
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...extra
  }) as MouseEvent

test('a plain click asks with the popover', () => {
  expect(linkGesture(click(), true, 'ask')).toBe('popover')
  expect(linkGesture(click(), false, 'ask')).toBe('popover')
})

test('⌘ (Ctrl off the Mac) opens the built-in browser; with ⇧ the system browser', () => {
  expect(linkGesture(click({ metaKey: true }), true, 'ask')).toBe('builtin')
  expect(linkGesture(click({ metaKey: true, shiftKey: true }), true, 'ask')).toBe('system')
  expect(linkGesture(click({ ctrlKey: true }), false, 'ask')).toBe('builtin')
  expect(linkGesture(click({ ctrlKey: true, shiftKey: true }), false, 'ask')).toBe('system')
  // Ctrl on the Mac is the context-menu click, not a link gesture.
  expect(linkGesture(click({ ctrlKey: true }), true, 'ask')).toBeNull()
})

test('other buttons and Alt do nothing', () => {
  expect(linkGesture(click({ button: 2 }), true, 'ask')).toBeNull()
  expect(linkGesture(click({ altKey: true }), true, 'ask')).toBeNull()
  expect(linkGesture(click({ shiftKey: true }), true, 'ask')).toBeNull()
})

test('with a place chosen, a plain click goes there and ⇧⌘ goes to the other one', () => {
  const plain = click()
  const mod = click({ metaKey: true })
  const other = click({ metaKey: true, shiftKey: true })
  const all = (links: 'builtin' | 'system') =>
    [plain, mod, other].map((e) => linkGesture(e, true, links))
  expect(all('builtin')).toEqual(['builtin', 'builtin', 'system'])
  expect(all('system')).toEqual(['system', 'system', 'builtin'])
})
