/** The saved logins, as the Browser's pages and Settings show them, and the offers to save one. */
import { create } from 'zustand'
import { browserLogins, type BrowserLogin, type LoginOffer } from '../../../lib/api'
import * as s from '../../../lib/bindings.zod'
import { listenTo } from '../../../lib/ipc'

/** The logins, by site, never with a password; and the login each tab asks about. */
export const useLogins = create<{ list: BrowserLogin[]; offers: Record<string, LoginOffer> }>()(
  () => ({ list: [], offers: {} })
)

/** Reads the logins. */
export const loadLogins = async () => useLogins.setState({ list: await browserLogins() })

/** The logins that fill on the page at `url` in `profile`: those of its exact site. */
export function loginsFor(list: BrowserLogin[], url: string, profile: string): BrowserLogin[] {
  const { origin } = new URL(url)
  return list.filter((l) => l.origin === origin && l.profile === profile)
}

/** A site as shown: without `https://`, but anything less safe is named. */
export const siteName = (origin: string) => origin.replace(/^https:\/\//, '')

/** Leaves only the offers of the tabs that `stay`. */
function keepOffers(stay: (tab: string) => boolean) {
  const all = Object.entries(useLogins.getState().offers)
  const left = all.filter(([tab]) => stay(tab))
  if (left.length < all.length) {
    useLogins.setState({ offers: Object.fromEntries(left) })
  }
}

/** Drops tab `tab`'s offer: it was answered. */
export const dropOffer = (tab: string) => keepOffers((t) => t !== tab)

/** Drops the offers of tabs that are gone: only `tabs` are left. */
export const forgetOffers = (tabs: Set<string>) => keepOffers((t) => tabs.has(t))

/** Follows the logins that worked in every page. Started once, from `App`; returns the stop. */
export function watchLogins(): () => void {
  const off = listenTo('browser://login', s.loginOfferSchema, (offer) =>
    useLogins.setState(({ offers }) => ({ offers: { ...offers, [offer.tab]: offer } }))
  )
  return () => void off.then((f) => f())
}
