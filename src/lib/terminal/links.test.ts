/** Tests for what a click on a terminal link does. */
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
  expect(linkGesture(click(), true)).toBe('popover')
  expect(linkGesture(click(), false)).toBe('popover')
})

test('⌘ (Ctrl off the Mac) opens the built-in browser; with ⇧ the system browser', () => {
  expect(linkGesture(click({ metaKey: true }), true)).toBe('builtin')
  expect(linkGesture(click({ metaKey: true, shiftKey: true }), true)).toBe('system')
  expect(linkGesture(click({ ctrlKey: true }), false)).toBe('builtin')
  expect(linkGesture(click({ ctrlKey: true, shiftKey: true }), false)).toBe('system')
  // Ctrl on the Mac is the context-menu click, not a link gesture.
  expect(linkGesture(click({ ctrlKey: true }), true)).toBeNull()
})

test('other buttons and Alt do nothing', () => {
  expect(linkGesture(click({ button: 2 }), true)).toBeNull()
  expect(linkGesture(click({ altKey: true }), true)).toBeNull()
  expect(linkGesture(click({ shiftKey: true }), true)).toBeNull()
})
