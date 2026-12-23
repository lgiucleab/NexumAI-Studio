/**
 * Going on after a stop nobody asked for (Phase 4 §6.2.11): a chat whose CLI crashed or whose
 * app was closed mid-turn is asked to carry on, from its Restart button or by itself when the app
 * opens again. The message text is Orca's (https://github.com/stablyai/orca), MIT,
 * Copyright (c) 2026 Lovecast Inc.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { BackChat } from '../lib/api'
import { useKeepRunning } from '../lib/terminal/keepRunning'
import { buildTranscript, fromStored, sessionLine } from '../features/chat/transcript'
import { useChatPrefs } from '../lib/chat-prefs'
import { RESTART_PROMPT } from '../features/chat/restartPrompt'
import { findSession, hostOfTarget, useApp } from './app'
import { onceOn } from './hosts'
import { STALE, useLimits } from './limits'

/** The agent terminals that ended with an error, by chat, until they run again. */
export const useCrashed = create<Record<string, boolean>>()(() => ({}))

/** Records how an agent's terminal stands: ended with this code, or running (undefined). */
export function terminalEnded(sessionId: string, code?: number | null) {
  // 130 is the user's own Ctrl+C.
  useCrashed.setState({ [sessionId]: !!code && code !== 130 })
}

/** Asks the agent to carry on, where it was: in its chat, or in its terminal. */
export async function restart(sessionId: string) {
  if (useCrashed.getState()[sessionId]) {
    await useApp.getState().openCli(sessionId)
    return
  }
  await useApp.getState().send({ sessionId }, RESTART_PROMPT)
}

/** How the chats whose agent went on while the app was closed were then, until each is opened. */
export const useBack = create<Record<string, BackChat['state'] | undefined>>()(() => ({}))

/**
 * The app has opened, or `host` is connected: takes up the chats that went on there without it,
 * then those that did not.
 */
export async function chatsBack(now?: number, host: string | null = null) {
  const back = await api.sessionsBack(useKeepRunning.getState().on, host).catch(() => [])
  if (!back && !host) {
    // The background program is slow to start; what surely ended can go on already.
    setTimeout(() => void chatsBack(), 10_000)
  }
  for (const { id, state } of back ?? []) {
    useBack.setState({ [id]: state })
    if (state !== 'working') {
      // All of it is stored by now, the open question too, which tells no one again.
      const stored = await api.sessionsMessages(id).catch(() => null)
      if (stored) {
        useApp.getState().goOnWith(id, fromStored(stored))
      }
    }
  }
  await resumeCutOff(now)
}

const TRIES = 'nexum.restarts'
/** So many times in so long a chat goes on by itself; one that brings the app down stops there. */
const MOST = 3
const WITHIN = 5 * 60_000

/** Counts one more try for chat `id`; false when it had too many just now (Orca's numbers). */
function mayTry(id: string, now: number): boolean {
  let all: Record<string, number[]> = {}
  try {
    all = JSON.parse(localStorage.getItem(TRIES) ?? '{}') as typeof all
  } catch {
    // Unreadable: none counted.
  }
  // Only what still counts is kept, so the list stays short.
  const recent = Object.entries(all).map(
    ([k, at]) => [k, at.filter((x) => now - x < WITHIN)] as const
  )
  const kept = Object.fromEntries(recent.filter(([, at]) => at.length > 0))
  const mine = kept[id] ?? []
  const may = mine.length < MOST
  localStorage.setItem(TRIES, JSON.stringify(may ? { ...kept, [id]: [...mine, now] } : kept))
  return may
}

/** Whether the chat was waiting for the user's answer, which "carry on" must not stand in for. */
async function wasAsking(id: string): Promise<boolean> {
  const stored = await api.sessionsMessages(id).catch(() => [])
  return sessionLine(buildTranscript(fromStored(stored)))?.kind === 'needs'
}

/**
 * The app has opened: goes on with the chats its end cut off, unless the setting is off. One
 * waiting for a limit keeps waiting; one from over a day ago, one that asked the user something
 * and one that was cut off again and again keep their Restart button.
 */
export async function resumeCutOff(now = Date.now()) {
  const ids = await api.sessionsCutOff().catch(() => [])
  if (!useChatPrefs.getState().resumeAfterRestart) {
    return
  }
  for (const id of ids) {
    const session = findSession(useApp.getState(), id)
    const since = now - (session?.lastActivityAt ?? 0)
    if (session?.mode === 'chat' && since < STALE && !useLimits.getState().waits[id]) {
      if ((await wasAsking(id)) || !mayTry(id, now)) {
        continue
      }
      const host = hostOfTarget(useApp.getState(), { sessionId: id })
      if (host) {
        // Its host is connected only later, and the user may have gone on by then.
        void onceOn(host).then(() => {
          if (findSession(useApp.getState(), id)?.status === 'error') {
            void restart(id)
          }
        })
      } else {
        await restart(id)
      }
    }
  }
}
