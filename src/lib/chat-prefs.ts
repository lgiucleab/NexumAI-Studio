/**
 * How chats behave (Settings → Chat, Phase 4 §6.2): what Enter does while the agent works, how
 * its steps show. Kept on this device.
 */
import { create } from 'zustand'
import type { Writer } from './api'

/** A word or phrase dictation hears, and what is written for it. */
export type SpokenWord = { heard: string; write: string }

/** The choices. */
export type ChatPrefs = {
  /** Enter queues while the agent works; off, it sends into the running turn. */
  queueFollowUps: boolean
  /** How a finished reply shows the agent's steps; what failed always shows. */
  toolDetail: 'hidden' | 'folded' | 'open'
  /** The details card shows beside a chat that has room for it. */
  details: boolean
  /** A chat stopped by a usage limit goes on by itself once the limit resets. */
  continueAfterReset: boolean
  /** Chats cut off by the end of the app go on when it opens again. */
  resumeAfterRestart: boolean
  /** After how many idle minutes an agent is stopped; 0 = never. */
  stopIdleAfter: number
  /** A chat goes to Archived once its pull request is merged. */
  archiveOnMerge: boolean
  /** After its first reply a chat gets a title written by its agent. */
  writeTitles: boolean
  /** Who writes titles, commit messages, pull requests and summaries; null = the chat's own CLI. */
  writer: Writer | null
  /** The speech model dictation uses, if downloaded; '' = the first that is. */
  speechModel: string
  /** The language dictated in, for models that can be told; '' = they find out. */
  speechLanguage: string
  /** What dictation hears wrong, and what it writes instead. */
  speechWords: SpokenWord[]
  /** The CLIs that move a chat to another account when a limit is reached. */
  switches: string[]
  /** The accounts no chat is moved to by itself. */
  notUsed: string[]
}

/** The idle times to choose from, in minutes. */
export const IDLE_MINUTES = [15, 30, 60, 240]

const KEY = 'nexum.chatPrefs'

/** What nobody has changed yet. */
const DEFAULTS: ChatPrefs = {
  queueFollowUps: true,
  toolDetail: 'folded',
  details: true,
  continueAfterReset: true,
  resumeAfterRestart: true,
  stopIdleAfter: 30,
  archiveOnMerge: false,
  writeTitles: true,
  writer: null,
  speechModel: '',
  speechLanguage: '',
  speechWords: [],
  // Not Claude: Anthropic's terms don't say whether switching at a limit is fine, so the user decides.
  switches: ['codex'],
  notUsed: []
}

/** The saved choices over the defaults; one of another type counts as not saved. */
export function saved(): ChatPrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    const good = Object.entries(DEFAULTS).filter(
      ([k, d]) => typeof v?.[k] === typeof d && Array.isArray(v[k]) === Array.isArray(d)
    )
    const prefs = { ...DEFAULTS, ...Object.fromEntries(good.map(([k]) => [k, v[k]])) }
    // Versions up to 0.3.0 kept the CLIs that were turned off.
    if (!v?.switches && Array.isArray(v?.noSwitch)) {
      prefs.switches = DEFAULTS.switches.filter((c) => !v.noSwitch.includes(c))
    }
    return prefs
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
