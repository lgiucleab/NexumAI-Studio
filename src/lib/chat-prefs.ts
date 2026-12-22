/**
 * How chats behave (Settings → Chat, Phase 4 §6.2): what Enter does while the agent works. Kept
 * on this device.
 */
import { create } from 'zustand'

/** The choices. */
export type ChatPrefs = {
  /** Enter queues while the agent works; off, it sends into the running turn. */
  queueFollowUps: boolean
  /** A chat stopped by a usage limit goes on by itself once the limit resets. */
  continueAfterReset: boolean
  /** Chats cut off by the end of the app go on when it opens again. */
  resumeAfterRestart: boolean
  /** After how many idle minutes an agent is stopped; 0 = never. */
  stopIdleAfter: number
  /** The speech model dictation uses, if downloaded; '' = the first that is. */
  speechModel: string
  /** The CLIs that do not move a chat to another account when a limit is reached. */
  noSwitch: string[]
  /** The accounts no chat is moved to by itself. */
  notUsed: string[]
}

/** The idle times to choose from, in minutes. */
export const IDLE_MINUTES = [15, 30, 60, 240]

const KEY = 'nexum.chatPrefs'

/** What nobody has changed yet. */
const DEFAULTS: ChatPrefs = {
  queueFollowUps: true,
  continueAfterReset: true,
  resumeAfterRestart: true,
  stopIdleAfter: 30,
  speechModel: '',
  noSwitch: [],
  notUsed: []
}

/** The saved choices over the defaults; one of another type counts as not saved. */
function saved(): ChatPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const good = Object.entries(DEFAULTS).filter(
      ([k, d]) => typeof v?.[k] === typeof d && Array.isArray(v[k]) === Array.isArray(d)
    )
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
