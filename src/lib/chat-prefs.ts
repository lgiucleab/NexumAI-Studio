/**
 * How chats behave (Settings → Chat, Phase 4 §6.2): what Enter does while the agent works. Kept
 * on this device.
 */
import { create } from 'zustand'

/** The choices. */
export type ChatPrefs = {
  /** Enter queues while the agent works; off, it sends into the running turn. */
  queueFollowUps: boolean
}

const KEY = 'nexum.chatPrefs'

/** What nobody has changed yet. */
const DEFAULTS: ChatPrefs = { queueFollowUps: true }

/** The saved choices over the defaults; one of another type counts as not saved. */
function saved(): ChatPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const good = Object.entries(DEFAULTS).filter(([k, d]) => typeof v?.[k] === typeof d)
    return { ...DEFAULTS, ...Object.fromEntries(good.map(([k]) => [k, v[k]])) }
  } catch {
    return DEFAULTS
  }
}

/** The choices, with the hook to read them. */
export const useChatPrefs = create<ChatPrefs>()(() => saved())

/** Changes some choices and keeps them. */
export function setChatPrefs(change: Partial<ChatPrefs>) {
  useChatPrefs.setState(change)
  localStorage.setItem(KEY, JSON.stringify(useChatPrefs.getState()))
}
