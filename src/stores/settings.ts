/**
 * The Settings window: whether it is open, which section it shows, and the
 * user's profile (name, email, photo) that the window and the sidebar's
 * profile button both draw.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { Profile } from '../lib/api'

/** The ten pages of Settings, in the order of the list. */
export const PAGES = [
  'general',
  'appearance',
  'accounts',
  'chat',
  'notifications',
  'connections',
  'browser',
  'code',
  'shortcuts',
  'sync'
] as const

/** One page of the Settings window. */
export type SectionId =
  | (typeof PAGES)[number]
  /** Apart, at the foot of the list. */
  | 'about'
  /** Getting started: the row at the foot of the list. */
  | 'start'
  /** One project's settings (`projectId`), listed under Projects. */
  | 'project'

/** Every page search and the jump palette find. */
export const SECTIONS = [...PAGES, 'about'] as const

/** The settings store's data and actions. */
export type SettingsStore = {
  open: boolean
  section: SectionId
  /** The project the `project` section shows. */
  projectId: string | null
  /** The SSH host whose Agents and Accounts are shown; null for this computer. */
  host: string | null
  /** Null until read, or when the backend could not tell. */
  profile: Profile | null
  /** Opens the window, on `section` if given, else where it was left. */
  show(section?: SectionId): void
  /** Opens the window on one project's settings. */
  showProject(projectId: string): void
  /** Closes the window. */
  close(): void
  /** Reads the profile again (after a photo change or a sign-in). */
  loadProfile(): Promise<void>
}

/** The Settings store. */
export const useSettings = create<SettingsStore>()((set, get) => ({
  open: false,
  section: 'general',
  projectId: null,
  host: null,
  profile: null,
  show(section) {
    set({ open: true, section: section ?? get().section })
  },
  showProject(projectId) {
    set({ open: true, section: 'project', projectId })
  },
  close() {
    set({ open: false })
  },
  async loadProfile() {
    // The avatar falls back to a glyph, so a failed read only keeps what was shown.
    const profile = await api.profileGet().catch(() => null)
    if (profile) {
      set({ profile })
    }
  }
}))
