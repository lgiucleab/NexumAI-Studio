/** Activity's view settings, kept on this device: what the sidebar shows and the list filters. */
import { create } from 'zustand'
import type { GroupBy } from './threads'

const KEY = 'nexum.activity'

/** The inbox's status filter. */
export type InboxStatus = 'all' | 'needs' | 'done' | 'failed'

/** What Activity remembers. */
export type ActivityPrefs = {
  /** The sidebar body: the project list or the Agents list (the sidebar bell). */
  body: 'projects' | 'agents'
  groupBy: GroupBy
  unreadOnly: boolean
  sideChats: boolean
  compact: boolean
  showSearch: boolean
  inboxUnreads: boolean
  inboxStatus: InboxStatus
}

export const DEFAULT_PREFS: ActivityPrefs = {
  body: 'projects',
  groupBy: 'status',
  unreadOnly: false,
  sideChats: false,
  compact: false,
  showSearch: false,
  inboxUnreads: false,
  inboxStatus: 'all'
}

/** The saved settings over the defaults. */
function load(): ActivityPrefs {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return DEFAULT_PREFS
  }
}

/** Activity's settings store. */
export const useActivityPrefs = create<ActivityPrefs>()(() => load())

/** Changes and saves some settings. */
export function setActivityPrefs(p: Partial<ActivityPrefs>): void {
  useActivityPrefs.setState(p)
  localStorage.setItem(KEY, JSON.stringify(useActivityPrefs.getState()))
}
