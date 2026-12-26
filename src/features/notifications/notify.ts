/**
 * Native notifications: which kinds are on and how each sounds, what is muted (all saved on this
 * device only), the rules for when Nexum is in front, and the one place that sends them. While Nexum is in front they
 * show in its corner (macOS hides the notifications of the app being used).
 */
import { useMemo, useSyncExternalStore } from 'react'
import * as api from '../../lib/api'
import type { Session, UsageInfo } from '../../lib/api'
import { hostOf } from '../../lib/place'
import type { TabContent } from '../../stores/layout'
import { appFocused, ask, focusedExtra } from '../../stores/windows'
import { showNote } from './note'
import { play } from './sounds'

/** The kinds of notification, in the order the settings list them. */
export const NOTE_KINDS = ['reply', 'permission', 'failure', 'near', 'terminal', 'queued'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]

/** This computer among the ones that may be quiet; the others are SSH hosts, by id. */
export const HERE = 'here'

/** A switch per kind, the focus rule, and the Dock badge (Activity's unread count). */
export type Prefs = Record<NoteKind, boolean> & {
  /** Nothing about a chat or terminal the user has in front of them. */
  quietViewed: boolean
  /** Nothing at all while Nexum is in front. */
  quietInFront: boolean
  dockBadge: boolean
  /** The sound of each kind (`sounds.ts`); one that is missing has the system's. */
  sounds: Partial<Record<NoteKind, string>>
  /** How loud Nexum's own sounds are, 0 to 1; the system's has its own volume. */
  volume: number
  /** Muted chats, by id, and muted worktrees, by folder. */
  muted: string[]
  /** The computers whose agents don't notify. A list of those off, so a new host is on. */
  quiet: string[]
}

const KEY = 'nexum.notifications'
/** Fired on `window` when the settings are saved. */
export const PREFS_EVENT = 'nexum:notify-prefs'
const DEFAULTS: Prefs = {
  // A finished reply only marks its chat unread, as in Orca.
  reply: false,
  permission: true,
  failure: true,
  near: false,
  terminal: true,
  queued: true,
  quietViewed: true,
  quietInFront: false,
  // Off by default, as in Orca.
  dockBadge: false,
  sounds: {},
  volume: 0.7,
  muted: [],
  quiet: []
}

/** The saved settings; anything missing or unreadable takes its default. */
export const loadPrefs = (): Prefs => parse(localStorage.getItem(KEY))

/** The settings as they are saved. */
function parse(raw: string | null): Prefs {
  try {
    const { onlyUnfocused, ...saved } = JSON.parse(raw ?? '{}') as Partial<Prefs> & {
      onlyUnfocused?: boolean
    }
    // The setting before these two: off meant everything, also about the chat on screen.
    return { ...DEFAULTS, ...(onlyUnfocused === false && { quietViewed: false }), ...saved }
  } catch {
    return { ...DEFAULTS }
  }
}

/** Saves the settings on this device. */
export function savePrefs(p: Prefs): void {
  localStorage.setItem(KEY, JSON.stringify(p))
  window.dispatchEvent(new Event(PREFS_EVENT))
}

/** Adds `value` to a list of the settings, or takes it out. */
export function flip(list: 'muted' | 'quiet', value: string): void {
  const p = loadPrefs()
  const has = p[list].includes(value)
  savePrefs({ ...p, [list]: has ? p[list].filter((x) => x !== value) : [...p[list], value] })
}

/** Runs `changed` when the settings are saved, here or in another window. */
function watch(changed: () => void) {
  window.addEventListener(PREFS_EVENT, changed)
  window.addEventListener('storage', changed)
  return () => {
    window.removeEventListener(PREFS_EVENT, changed)
    window.removeEventListener('storage', changed)
  }
}

/** The saved settings, kept current. */
export function usePrefs(): Prefs {
  const raw = useSyncExternalStore(watch, () => localStorage.getItem(KEY))
  return useMemo(() => parse(raw), [raw])
}

/** The chat a notification is about. */
export type About = Pick<Session, 'id' | 'worktreePath'>

/** Whether the user muted a chat, or the worktree it works in. */
export const isMuted = (p: Prefs, about: About): boolean =>
  p.muted.includes(about.id) || (!!about.worktreePath && p.muted.includes(about.worktreePath))

/** Where the user is: in another app, in Nexum, or looking at what the notification is about. */
export type Place = 'away' | 'here' | 'viewing'

/** Whether a `kind` notification goes out, given the settings and where the user is. */
export function shouldNotify(kind: NoteKind, p: Prefs, place: Place, about?: About): boolean {
  return (
    p[kind] &&
    !(p.quietInFront && place !== 'away') &&
    !(p.quietViewed && place === 'viewing') &&
    !p.quiet.includes(hostOf(about?.worktreePath) ?? HERE) &&
    !(about && isMuted(p, about))
  )
}

/**
 * Sends a `kind` notification, with its sound, if the settings allow it. `tab` is what a click
 * opens; `viewing`: the user has it in front of them. Never throws.
 */
export async function send(
  kind: NoteKind,
  title: string,
  body: string,
  about?: About,
  tab?: TabContent,
  viewing = false
): Promise<void> {
  const p = loadPrefs()
  const place = viewing ? 'viewing' : appFocused() ? 'here' : 'away'
  if (!shouldNotify(kind, p, place, about)) {
    return
  }
  const sound = p.sounds[kind] ?? 'system'
  // A file that is gone or can't be played: the system's sound, rather than none.
  const system =
    sound === 'system' ||
    (await play(sound, p.volume).then(
      () => false,
      () => true
    ))
  // Asked again: reading a sound takes a moment.
  if (!appFocused()) {
    await api.notify(title, body, system, tab ?? null).catch(() => undefined)
    return
  }
  // In the window the user is in.
  const extra = document.hasFocus() ? null : focusedExtra()
  const note = { title, body, tab }
  if (extra) {
    void ask(extra, 'windows://note', note)
  } else {
    showNote(note)
  }
}

/** A limit window that just got that far. */
export type Reached = { window: 'fiveHour' | 'sevenDay'; resetsAt: string | null; pct: number }

/** From here a limit is nearly reached, as the status bar's chips turn amber. */
export const NEAR = 80

/**
 * Windows of `usage` at `from`% that `seen` hasn't reported yet for this account.
 * A window is keyed by its reset time, so the next window reports again.
 */
export function limitsReached(
  accountId: string,
  usage: UsageInfo,
  seen: Set<string>,
  from = 100
): Reached[] {
  const windows = [
    { window: 'fiveHour' as const, pct: usage.five_hour_pct, resetsAt: usage.five_hour_resets_at },
    { window: 'sevenDay' as const, pct: usage.seven_day_pct, resetsAt: usage.seven_day_resets_at }
  ]
  const out: Reached[] = []
  for (const w of windows) {
    const key = `${accountId}:${w.window}:${w.resetsAt}`
    // Below it forgets it, so a window with no reset time can report again.
    if ((w.pct ?? 0) < from) {
      seen.delete(key)
      continue
    }
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push({ window: w.window, resetsAt: w.resetsAt, pct: w.pct ?? 0 })
  }
  return out
}
