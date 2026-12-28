/**
 * Every shortcut of the app (Phase 4 §6.9.4): its keys here, the user's own in `keybindings.json`.
 * Whatever listens for one asks `pressed`, and whatever names its keys asks `keyText`, so a change
 * reaches both. Keys are written as Tauri accelerators (`CmdOrCtrl+Shift+J`), as the menus need.
 * Keys inside lists, dialogs, the text editor and terminal programs are not in here.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import { browserKeys, keysRead, keysWrite, type ApiError, type BrowserKey } from '../api'
import { isMac } from '../platform'
import { layoutLetterFromKeyEvent } from './layout-letter'

/** Where a shortcut works; two with the same keys only meet when one of them works everywhere. */
type Where = 'app' | 'chat' | 'card' | 'terminal' | 'changes' | 'browser'
/** The heading a shortcut is under in Settings. */
export const KEY_GROUPS = ['most', 'chats', 'panels', 'terminal', 'window'] as const
export type KeyGroup = (typeof KEY_GROUPS)[number]

/** Id, heading, where it works, and its keys (null: none until the user sets them). */
const TABLE = [
  ['newChat', 'most', 'app', 'CmdOrCtrl+N'],
  ['jump', 'most', 'app', 'CmdOrCtrl+K'],
  ['quickOpen', 'most', 'app', 'CmdOrCtrl+P'],
  ['settings', 'window', 'app', 'CmdOrCtrl+,'],
  ['sidebar', 'most', 'app', 'CmdOrCtrl+B'],
  ['rightPanel', 'panels', 'app', null],
  ['nextPart', 'window', 'app', 'F6'],
  ['previousPart', 'window', 'app', 'Shift+F6'],
  ['find', 'window', 'app', 'CmdOrCtrl+F'],
  ['zoomIn', 'window', 'app', 'CmdOrCtrl+='],
  ['zoomOut', 'window', 'app', 'CmdOrCtrl+-'],
  ['zoomReset', 'window', 'app', 'CmdOrCtrl+0'],
  ['hidePersonal', 'window', 'app', 'CmdOrCtrl+Shift+H'],
  ['openChat', 'chats', 'app', 'CmdOrCtrl+1'],
  ['nextTab', 'panels', 'app', 'CmdOrCtrl+Shift+]'],
  ['previousTab', 'panels', 'app', 'CmdOrCtrl+Shift+['],
  ['nextSameTab', 'panels', 'app', 'CmdOrCtrl+Alt+]'],
  ['previousSameTab', 'panels', 'app', 'CmdOrCtrl+Alt+['],
  ['recentTab', 'panels', 'app', isMac ? 'Ctrl+Tab' : 'CmdOrCtrl+Tab'],
  ['continueIn', 'chats', 'app', isMac ? 'CmdOrCtrl+Shift+J' : 'CmdOrCtrl+Shift+F11'],
  ['changes', 'panels', 'app', 'CmdOrCtrl+Shift+D'],
  ['browser', 'terminal', 'app', 'CmdOrCtrl+Shift+B'],
  ['files', 'panels', 'app', 'CmdOrCtrl+Shift+F'],
  ['terminal', 'terminal', 'app', 'CmdOrCtrl+J'],
  ['sidechat', 'panels', 'app', 'CmdOrCtrl+;'],
  ['floatingTerminal', 'terminal', 'app', 'CmdOrCtrl+Alt+A'],
  ['allow', 'chats', 'card', 'CmdOrCtrl+Enter'],
  ['sendOther', 'chats', 'chat', 'CmdOrCtrl+Enter'],
  ['saveDraft', 'chats', 'chat', 'CmdOrCtrl+S'],
  ['stopAgent', 'chats', 'app', null],
  ['commit', 'chats', 'changes', 'CmdOrCtrl+Enter'],
  ['findNext', 'terminal', 'terminal', 'CmdOrCtrl+G'],
  ['findPrevious', 'terminal', 'terminal', 'CmdOrCtrl+Shift+G'],
  ['reload', 'terminal', 'browser', 'CmdOrCtrl+R'],
  ['hardReload', 'terminal', 'browser', 'CmdOrCtrl+Shift+R'],
  ['devtools', 'terminal', 'browser', isMac ? 'CmdOrCtrl+Alt+I' : 'CmdOrCtrl+Shift+I']
] as const satisfies readonly (readonly [string, KeyGroup, Where, string | null])[]

export type KeyCommand = (typeof TABLE)[number][0]
/** A quick command's place in the file: only the user gives it keys. */
export type QuickKey = `quick:${string}`
/** Anything that can have keys. */
export type KeyId = KeyCommand | QuickKey
/** One shortcut. */
type Shortcut = { id: KeyCommand; group: KeyGroup; where: Where; keys: string | null }
/** All of them, in the order that settles which one wins. */
export const SHORTCUTS: Shortcut[] = TABLE.map(([id, group, where, keys]) => ({
  id,
  group,
  where,
  keys
}))

type Keys = {
  /** What the file says, by command (null: no keys). It may hold names this version doesn't know. */
  changed: Record<string, string | null>
  /** The file can't be read; the standard keys are used. */
  broken: boolean
  /** Keys are being recorded: no shortcut runs. */
  recording: boolean
}

/** The user's keys, kept current. */
export const useKeys = create<Keys>()(() => ({ changed: {}, broken: false, recording: false }))

const MODS = ['CmdOrCtrl', 'Ctrl', 'Alt', 'Shift'] as const
type Mod = (typeof MODS)[number]
/** Other names a person may write in the file. */
const ALIAS: Record<string, Mod> = {
  cmdorctrl: 'CmdOrCtrl',
  commandorcontrol: 'CmdOrCtrl',
  mod: 'CmdOrCtrl',
  cmd: 'CmdOrCtrl',
  command: 'CmdOrCtrl',
  ctrl: isMac ? 'Ctrl' : 'CmdOrCtrl',
  control: isMac ? 'Ctrl' : 'CmdOrCtrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift'
}
/** Keys with a name, as the browser and Tauri both call them. */
const NAMED =
  /^(Enter|Tab|Space|Backspace|Delete|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|F([1-9]|1\d|2[0-4]))$/i
/** What the punctuation keys of a US keyboard type without Shift. */
const CODES: Record<string, string> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Backquote: '`',
  Backslash: '\\',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Space: 'Space'
}

/** Keys in the one way they are compared and saved, or null when they are no shortcut. */
export function tidyKeys(text: string): string | null {
  const parts = text.split('+').map((p) => p.trim())
  const last = parts.pop() ?? ''
  const mods = parts.map((p) => ALIAS[p.toLowerCase()])
  const key = [...last].length === 1 ? last.toUpperCase() : NAMED.test(last) ? named(last) : null
  if (!key || mods.some((m) => !m)) {
    return null
  }
  const held = MODS.filter((m) => mods.includes(m))
  return held.some((m) => m !== 'Shift') || /^F\d/.test(key) ? [...held, key].join('+') : null
}

/** A named key's usual capitals: `pagedown` is `PageDown`. */
function named(key: string): string {
  const all = ['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
  return (
    all.find((k) => k.toLowerCase() === key.toLowerCase()) ??
    key[0].toUpperCase() + key.slice(1).toLowerCase()
  )
}

/** The keys `id` has until the user changes them. */
const standardOf = (id: KeyId) => SHORTCUTS.find((s) => s.id === id)?.keys ?? null

/** The keys of `id` now, or null when it has none. */
export function keysOf(id: KeyId, changed = useKeys.getState().changed): string | null {
  const mine = changed[id]
  // Keys the file gets wrong are as good as not there.
  const own = typeof mine === 'string' ? tidyKeys(mine) : mine
  return own === undefined || (own === null && mine !== null) ? standardOf(id) : own
}

/** The other shortcuts that the keys of `id` would run too. */
export function sameKeys(id: KeyId, changed = useKeys.getState().changed): KeyCommand[] {
  const keys = keysOf(id, changed)
  const where = SHORTCUTS.find((s) => s.id === id)?.where ?? 'app'
  return SHORTCUTS.filter(
    (s) =>
      keys !== null &&
      s.id !== id &&
      (s.where === where || s.where === 'app' || where === 'app') &&
      // Any digit opens its chat.
      keysOf(s.id, changed) === (s.id === 'openChat' ? keys.replace(/[1-9]$/, '1') : keys)
  ).map((s) => s.id)
}

/** What the pressed key may be called: what it types, and what it is on a US keyboard. */
function names(e: KeyboardEvent): string[] {
  const code = e.code ?? ''
  const letter = code.startsWith('Key') ? code.slice(3) : ''
  const plain = CODES[code] ?? (code.startsWith('Digit') ? code.slice(5) : letter)
  if (e.key.length > 1 && e.key !== 'Dead') {
    return [e.key]
  }
  if (e.key === ' ') {
    return ['Space']
  }
  // With ⌥ held a Mac types another character, so the physical key says which it is.
  if (e.altKey || e.key === '' || e.key === 'Dead') {
    return plain ? [plain] : [e.key.toUpperCase()]
  }
  const typed = layoutLetterFromKeyEvent(e).toUpperCase()
  if (typed) {
    return [typed]
  }
  const char = e.key === '+' ? '=' : e.key
  // Shift+] types "}" on one keyboard and "*" on another.
  return (e.shiftKey || code.startsWith('Bracket')) && plain && plain !== letter
    ? [char, plain]
    : [char]
}

/** Whether `e` is `keys`; with `digits`, any of 1 to 9 stands for the 1 in them. */
function hits(keys: string, e: KeyboardEvent, digits: boolean): boolean {
  const parts = keys.split('+')
  const key = parts.pop() ?? ''
  const held = (m: Mod) => parts.includes(m)
  if (
    (isMac ? e.metaKey : e.ctrlKey) !== held('CmdOrCtrl') ||
    (isMac && e.ctrlKey !== held('Ctrl')) ||
    e.altKey !== held('Alt') ||
    // AltGr counts as Ctrl+Alt but types a letter on some layouts.
    e.getModifierState?.('AltGraph')
  ) {
    return false
  }
  const found = names(e).some((n) => (digits && key === '1' ? /^[1-9]$/.test(n) : n === key))
  // Some layouts need Shift for the character itself (";" on Spanish ones).
  const typed = e.key === key || (key === '=' && e.key === '+')
  return found && (e.shiftKey === held('Shift') || (!held('Shift') && typed && !/[a-z]/i.test(key)))
}

/** Whether `e` is the shortcut `id`, and no earlier one has the same keys. */
export function pressed(id: KeyCommand, e: KeyboardEvent): boolean {
  const { changed, recording } = useKeys.getState()
  const keys = keysOf(id, changed)
  if (recording || keys === null || !hits(keys, e, id === 'openChat')) {
    return false
  }
  const order = (x: KeyCommand) => SHORTCUTS.findIndex((s) => s.id === x)
  return !sameKeys(id, changed).some((other) => order(other) < order(id))
}

/** Which of the quick commands `ids` `e` runs, if any: a fixed shortcut with the same keys wins. */
export function quickPressed(e: KeyboardEvent, ids: string[]): string | undefined {
  const { changed, recording } = useKeys.getState()
  return ids.find((id) => {
    const keys = keysOf(`quick:${id}`, changed)
    return (
      !recording &&
      keys !== null &&
      hits(keys, e, false) &&
      !sameKeys(`quick:${id}`, changed).length
    )
  })
}

/** Which chat `e` opens (1 to 9), or 0. */
export function pressedDigit(e: KeyboardEvent): number {
  return pressed('openChat', e) ? Number(names(e).find((n) => /^[1-9]$/.test(n))) : 0
}

/** The keys `e` holds, for recording; null while there is only a modifier or a bare key. */
export function keysFrom(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) {
    return null
  }
  const key = names(e).at(-1)!
  const mods = [
    (isMac ? e.metaKey : e.ctrlKey) && 'CmdOrCtrl',
    isMac && e.ctrlKey && 'Ctrl',
    e.altKey && 'Alt',
    e.shiftKey && 'Shift'
  ].filter(Boolean)
  return tidyKeys([...mods, key].join('+'))
}

/** Keys that every text field needs, or that the system takes first. */
export function isTaken(keys: string): boolean {
  const both = ['C', 'V', 'X', 'A', 'Z', 'Shift+Z']
  const mac = ['Q', 'H', 'M', 'Alt+H', 'Tab', 'Space']
  return (isMac ? [...both, ...mac] : [...both, 'Y']).some((k) => keys === `CmdOrCtrl+${k}`)
}

const GLYPHS: Record<string, string> = {
  Ctrl: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  CmdOrCtrl: '⌘',
  Enter: '↵',
  Tab: '⇥',
  Backspace: '⌫',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→'
}

/** An accelerator as key caps for this OS: ⇧ ⌘ Z on macOS, Ctrl Shift Z elsewhere. */
export function keyCaps(accel: string, mac = isMac): string[] {
  const parts = accel.split('+')
  const key = parts.pop() ?? ''
  if (!mac) {
    const arrow = key.startsWith('Arrow') ? GLYPHS[key] : key
    return [...MODS.filter((m) => parts.includes(m)), arrow].map((p) =>
      p === 'CmdOrCtrl' ? 'Ctrl' : p
    )
  }
  // macOS lists modifiers as ⌃⌥⇧⌘.
  const held = (['Ctrl', 'Alt', 'Shift', 'CmdOrCtrl'] as const).filter((m) => parts.includes(m))
  return [...held, key].map((p) => GLYPHS[p] ?? p)
}

/** An accelerator as this OS writes it: ⇧⌘Z on macOS, Ctrl+Shift+Z elsewhere. */
export const accelText = (accel: string, mac = isMac) => keyCaps(accel, mac).join(mac ? '' : '+')

/** The keys of `id` as text, kept current; null when it has none. */
export function useKeyText(id: KeyCommand): string | null {
  const keys = useKeys((s) => keysOf(id, s.changed))
  return keys && accelText(keys)
}

/** The keys that open the `n`th chat, as text. */
export function useDigitText(n: number | null): string | null {
  const text = useKeyText('openChat')
  return text && n !== null ? text.replace(/1$/, String(n)) : null
}

/** What a page of the Browser must hand to Nexum while it has the keyboard. */
const PAGE_KEYS: [BrowserKey, KeyCommand][] = [
  ['find', 'find'],
  ['zoom_in', 'zoomIn'],
  ['zoom_out', 'zoomOut'],
  ['zoom_reset', 'zoomReset'],
  ['reload', 'reload'],
  ['hard_reload', 'hardReload'],
  ['devtools', 'devtools']
]

/** The Browser's shortcut `e` is, if any. */
export const pageKey = (e: KeyboardEvent): BrowserKey | null =>
  PAGE_KEYS.find(([, id]) => pressed(id, e))?.[0] ?? null

/** Reads the file, at the start and whenever a window comes to the front (it may have been edited). */
export async function loadKeys() {
  const { keys, broken } = await keysRead()
  if (JSON.stringify(keys) !== JSON.stringify(useKeys.getState().changed)) {
    useKeys.setState({ changed: keys })
    await tellPages()
  }
  useKeys.setState({ broken })
}

/** Tells the Browser's pages which keys are Nexum's. */
const tellPages = () => browserKeys(PAGE_KEYS.map(([key, id]) => ({ key, accel: keysOf(id) })))

/** Gives `id` new keys (null: none; undefined: its standard ones), and saves the file. */
export function setKeys(id: KeyId, keys: string | null | undefined): Promise<void> {
  const { [id]: _, ...rest } = useKeys.getState().changed
  const standard = standardOf(id)
  return saveKeys(keys === undefined || keys === standard ? rest : { ...rest, [id]: keys })
}

/** Saves the user's keys ({}: the standard ones again). They stay as they were if that fails. */
export async function saveKeys(changed: Keys['changed']) {
  await keysWrite(changed)
  useKeys.setState({ changed, broken: false })
  await tellPages()
}

/** Follows the file from now on; `onError` gets why it can't be read. */
export function startKeys(onError: (e: ApiError) => void) {
  const load = () => void loadKeys().catch(onError)
  load()
  window.addEventListener('focus', load)
  return () => window.removeEventListener('focus', load)
}
