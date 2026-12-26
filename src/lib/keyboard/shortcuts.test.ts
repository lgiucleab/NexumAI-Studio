/** Tests for the shortcuts: which key press is which one, changing them, and how they are written. */
import { beforeEach, expect, test, vi } from 'vitest'
import * as api from '../api'
import {
  accelText,
  isTaken,
  keyCaps,
  keysFrom,
  keysOf,
  loadKeys,
  pageKey,
  pressed,
  pressedDigit,
  quickPressed,
  sameKeys,
  setKeys,
  SHORTCUTS,
  tidyKeys,
  useKeys
} from './shortcuts'

/** A key press with Ctrl held (the tests don't run as macOS). */
const press = (key: string, more: KeyboardEventInit = {}) =>
  new KeyboardEvent('keydown', { key, ctrlKey: true, ...more })

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'keysWrite').mockResolvedValue(undefined)
  vi.spyOn(api, 'browserKeys').mockResolvedValue(undefined)
  useKeys.setState({ changed: {}, broken: false, recording: false })
})

test('the standard keys are written the way they are compared, and none meet', () => {
  for (const s of SHORTCUTS) {
    expect(s.keys && tidyKeys(s.keys), s.id).toBe(s.keys)
    expect(sameKeys(s.id), s.id).toEqual([])
  }
})

test('a key press is a shortcut only with exactly its modifiers', () => {
  expect(pressed('jump', press('k'))).toBe(true)
  expect(pressed('jump', press('K', { shiftKey: true }))).toBe(false)
  expect(pressed('jump', press('k', { altKey: true, code: 'KeyK' }))).toBe(false)
  expect(pressed('jump', new KeyboardEvent('keydown', { key: 'k' }))).toBe(false)
  expect(pressed('changes', press('D', { shiftKey: true }))).toBe(true)
})

test('other keyboards: Cyrillic letters, and characters that need Shift or sit elsewhere', () => {
  expect(pressed('jump', press('л', { code: 'KeyK' }))).toBe(true)
  // AZERTY's A sits on the US Q.
  expect(pressed('jump', press('a', { code: 'KeyK' }))).toBe(false)
  expect(pressed('sidechat', press(';', { shiftKey: true, code: 'Comma' }))).toBe(true)
  expect(pressed('nextTab', press('*', { shiftKey: true, code: 'BracketRight' }))).toBe(true)
  expect(pressed('zoomIn', press('+', { shiftKey: true, code: 'Equal' }))).toBe(true)
  expect(pressed('zoomOut', press('_', { shiftKey: true, code: 'Minus' }))).toBe(false)
  // AZERTY's "-" sits on the US 6: it zooms, and opens no chat.
  expect(pressed('zoomOut', press('-', { code: 'Digit6' }))).toBe(true)
  expect(pressedDigit(press('-', { code: 'Digit6' }))).toBe(0)
})

test('new keys replace the old ones and are saved; none and the standard ones work too', async () => {
  await setKeys('jump', 'CmdOrCtrl+Shift+L')
  expect(api.keysWrite).toHaveBeenLastCalledWith({ jump: 'CmdOrCtrl+Shift+L' })
  expect(pressed('jump', press('k'))).toBe(false)
  expect(pressed('jump', press('L', { shiftKey: true }))).toBe(true)
  await setKeys('jump', null)
  expect(pressed('jump', press('L', { shiftKey: true }))).toBe(false)
  expect(keysOf('jump')).toBeNull()
  await setKeys('jump', undefined)
  expect(useKeys.getState().changed).toEqual({})
  await setKeys('jump', 'CmdOrCtrl+K')
  expect(useKeys.getState().changed).toEqual({})
})

test('keys stay as they were when they cannot be saved', async () => {
  vi.spyOn(api, 'keysWrite').mockRejectedValue({ code: 'x', message: '' })
  await expect(setKeys('jump', null)).rejects.toBeDefined()
  expect(keysOf('jump')).toBe('CmdOrCtrl+K')
})

test('with the same keys the first one wins; places that never meet share them', async () => {
  await setKeys('terminal', 'CmdOrCtrl+K')
  expect(sameKeys('terminal')).toEqual(['jump'])
  expect(pressed('jump', press('k'))).toBe(true)
  expect(pressed('terminal', press('k'))).toBe(false)
  expect(sameKeys('commit')).toEqual([])
  expect(pressed('commit', press('Enter'))).toBe(true)
  expect(pressed('sendOther', press('Enter'))).toBe(true)
})

test('any digit opens its chat, with whatever is held', async () => {
  expect(pressedDigit(press('3'))).toBe(3)
  await setKeys('openChat', 'CmdOrCtrl+Alt+1')
  expect(pressedDigit(press('3'))).toBe(0)
  expect(pressedDigit(press('£', { altKey: true, code: 'Digit3' }))).toBe(3)
})

test('the file: other spellings are read, wrong keys count as not there, unknown names stay', async () => {
  vi.spyOn(api, 'keysRead').mockResolvedValue({
    keys: { jump: 'shift+ctrl+l', files: 'Banana', later: 'CmdOrCtrl+9' },
    broken: false
  })
  await loadKeys()
  expect(keysOf('jump')).toBe('CmdOrCtrl+Shift+L')
  expect(keysOf('files')).toBe('CmdOrCtrl+Shift+F')
  await setKeys('files', null)
  expect(api.keysWrite).toHaveBeenLastCalledWith({
    jump: 'shift+ctrl+l',
    files: null,
    later: 'CmdOrCtrl+9'
  })
})

test('recording takes a key with a modifier, or a function key', () => {
  expect(keysFrom(press('Control'))).toBeNull()
  expect(keysFrom(new KeyboardEvent('keydown', { key: 'a' }))).toBeNull()
  expect(keysFrom(new KeyboardEvent('keydown', { key: 'A', shiftKey: true }))).toBeNull()
  expect(keysFrom(new KeyboardEvent('keydown', { key: 'F5' }))).toBe('F5')
  expect(keysFrom(press('}', { shiftKey: true, code: 'BracketRight' }))).toBe('CmdOrCtrl+Shift+]')
  expect(keysFrom(press('PageDown'))).toBe('CmdOrCtrl+PageDown')
  expect(isTaken('CmdOrCtrl+C')).toBe(true)
  expect(isTaken('CmdOrCtrl+Shift+C')).toBe(false)
})

test('nothing runs while keys are recorded', () => {
  useKeys.setState({ recording: true })
  expect(pressed('jump', press('k'))).toBe(false)
})

test('the pages of the Browser learn the keys, and beside a page they are the same', async () => {
  await setKeys('reload', 'F5')
  expect(vi.mocked(api.browserKeys).mock.lastCall![0]).toContainEqual({
    key: 'reload',
    accel: 'F5'
  })
  expect(pageKey(new KeyboardEvent('keydown', { key: 'F5' }))).toBe('reload')
  expect(pageKey(press('r'))).toBeNull()
  expect(pageKey(press('f'))).toBe('find')
})

test('keys are written as each system does', () => {
  expect(accelText('CmdOrCtrl+Shift+Z', true)).toBe('⇧⌘Z')
  expect(accelText('CmdOrCtrl+Shift+Z', false)).toBe('Ctrl+Shift+Z')
  expect(keyCaps('CmdOrCtrl+Alt+ArrowUp', true)).toEqual(['⌥', '⌘', '↑'])
  expect(accelText('CmdOrCtrl+Enter', false)).toBe('Ctrl+Enter')
})

test("a quick command's key runs it, unless a fixed shortcut has the same keys", async () => {
  await setKeys('quick:c1', 'CmdOrCtrl+Alt+T')
  const t = press('t', { altKey: true, code: 'KeyT' })
  expect(quickPressed(t, ['c1'])).toBe('c1')
  // One that was deleted, or belongs to another project, is not among the ids.
  expect(quickPressed(t, ['c2'])).toBeUndefined()
  await setKeys('quick:c1', 'CmdOrCtrl+K')
  expect(sameKeys('quick:c1')).toEqual(['jump'])
  expect(quickPressed(press('k'), ['c1'])).toBeUndefined()
  // ⌘5 opens the fifth chat, though the table says ⌘1.
  await setKeys('quick:c1', 'CmdOrCtrl+5')
  expect(sameKeys('quick:c1')).toEqual(['openChat'])
  await setKeys('quick:c1', null)
  expect(useKeys.getState().changed).toEqual({})
})
