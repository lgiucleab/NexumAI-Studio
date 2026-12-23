/** The Browser's profiles, each with its own sign-ins, as Settings and the page menu show them. */
import type { TFunction } from 'i18next'
import { create } from 'zustand'
import {
  browserProfileAdd,
  browserProfileClear,
  browserProfileRemove,
  browserProfiles,
  type ApiError,
  type BrowserProfile
} from '../../lib/api'
import { setBrowserPrefs, useBrowserPrefs } from '../../lib/browserPrefs'
import { toastError } from '../../lib/toast'
import { forgetProfile } from './pages'

/** The profile that is always there. */
export const DEFAULT_PROFILE = 'default'

/** The profiles, the default first; empty until read. */
export const useProfiles = create<{ list: BrowserProfile[] }>()(() => ({ list: [] }))

/** A profile's name as shown: the default one has none of its own. */
export const profileName = (t: TFunction, p: BrowserProfile | undefined) =>
  p?.name || t('browser.profile.default')

/** The profile called `id`, or the default one when it is gone. */
export const profileOf = (list: BrowserProfile[], id: string | undefined) =>
  list.find((p) => p.id === id) ?? list.find((p) => p.id === DEFAULT_PROFILE)

/** Runs `call`, then reads the list again; a failure reaches the error bar. */
async function thenRead(call?: () => Promise<unknown>) {
  try {
    await call?.()
    useProfiles.setState({ list: await browserProfiles() })
  } catch (e) {
    toastError(e as ApiError)
  }
}

/** Reads the profiles. */
export const loadProfiles = () => thenRead()

/** Adds a profile called `name`. */
export const addProfile = (name: string) => thenRead(() => browserProfileAdd(name))

/** Removes profile `id`: its tabs, and new ones, go on in the default profile. */
export const removeProfile = (id: string) =>
  thenRead(async () => {
    await browserProfileRemove(id)
    if (useBrowserPrefs.getState().profile === id) {
      setBrowserPrefs({ profile: DEFAULT_PROFILE })
    }
    forgetProfile(id)
  })

/** Signs out of every site in profile `id`. */
export const clearProfile = (id: string) => thenRead(() => browserProfileClear(id))
