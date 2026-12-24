/**
 * The rail's pages (spec 4.5, after Orca's `components/app-rail/app-rail-destinations.ts`):
 * Nexum's pages in rail order, which of them are pinned to the rail (the rest sit in its "…"
 * menu), and opening one. The pins are kept on this device.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useSyncExternalStore } from 'react'
import { useApp } from '../../stores/app'

/** Every rail page, in the order the rail and its menu list them. */
export const RAIL_PAGES = [
  'activity',
  'tasks',
  'automations',
  'compare',
  'teams',
  'bots',
  'usage',
  'plugins',
  'skills',
  'phone'
] as const
/** One rail page. */
export type RailPageId = (typeof RAIL_PAGES)[number]

/** Pinned until the user changes it, on installs from before the UI audit. */
const DEFAULT_PINNED: RailPageId[] = ['activity', 'tasks', 'automations', 'compare', 'teams']
/** What a new install starts with; the others are under More. */
const NEW_PINNED: RailPageId[] = ['activity', 'tasks', 'usage', 'plugins']
const STORAGE_KEY = 'nexum.railPinned'
/** Pages added since pins are saved, and what is set once the saved pins say whether each is one. */
const ADDED: [RailPageId, string][] = [
  ['activity', 'nexum.railActivityKnown'],
  ['automations', 'nexum.railAutomationsKnown']
]
const listeners = new Set<() => void>()

/** Whether a screen name is a rail page. */
export function isRailPage(screen: string): screen is RailPageId {
  return (RAIL_PAGES as readonly string[]).includes(screen)
}

/** The pinned pages, in rail order. */
export function pinnedPages(): RailPageId[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(saved)) {
      // Pins saved before a page existed get it pinned, as a new install does.
      const added = ADDED.filter(([, key]) => localStorage.getItem(key) !== '1').map(([p]) => p)
      return RAIL_PAGES.filter((p) => saved.includes(p) || added.includes(p))
    }
  } catch {
    // A damaged value falls back to the defaults.
  }
  return [...DEFAULT_PINNED]
}

/** Pins `page` to the rail or moves it back to the "…" menu. */
export function setPinned(page: RailPageId, pinned: boolean) {
  const now = new Set(pinnedPages())
  if (pinned) {
    now.add(page)
  } else {
    now.delete(page)
  }
  save(RAIL_PAGES.filter((p) => now.has(p)))
}

/** Gives a new install its rail. */
export const pinForNewInstall = () => save(NEW_PINNED)

/** Keeps the pins and shows them. */
function save(pages: RailPageId[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(pages))
  ADDED.forEach(([, key]) => localStorage.setItem(key, '1'))
  listeners.forEach((l) => l())
}

// The same array until the pins change, as useSyncExternalStore needs.
let snapshot: RailPageId[] = []

/** The pinned pages, re-rendering when they change. */
export function usePinnedPages(): RailPageId[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    () => {
      const now = pinnedPages()
      return now.join() === snapshot.join() ? snapshot : (snapshot = now)
    }
  )
}

/** Shows `page`; Settings closes, as from any screen. */
export function openRailPage(page: RailPageId) {
  useApp.getState().setScreen(page)
}
