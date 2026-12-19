/** The pet's settings, kept in localStorage: on (Appearance), shown (status-bar menu), size, place. */
import { create } from 'zustand'

const SETTINGS_KEY = 'nexum.pet'
/** Where the pet was dropped last, as {x, y} in CSS pixels. */
export const POSITION_KEY = 'nexum.petPosition'
export const PET_MIN = 60
export const PET_MAX = 360

/** What the pet keeps. `enabled` is the Appearance switch; `hidden` the menu's Hide. */
export type PetSettings = { enabled: boolean; hidden: boolean; size: number }

const DEFAULTS: PetSettings = { enabled: false, hidden: false, size: 120 }

/** The saved settings, or the defaults (off) when none or unreadable. */
function load(): PetSettings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

/** The pet's settings store. */
export const usePet = create<PetSettings>()(() => load())

/** Changes and saves some settings. */
export function setPet(p: Partial<PetSettings>): void {
  usePet.setState(p)
  const { enabled, hidden, size } = usePet.getState()
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({ enabled, hidden, size }))
}
