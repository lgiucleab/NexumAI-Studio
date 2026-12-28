/**
 * The open pull requests of the projects on screen, by branch, for the red chip on a chat's row
 * (Phase 4 §6.4.1). One `gh` call per project a minute while the window is visible. When the user
 * wants it, a chat whose pull request was merged goes to Archived.
 */
import { useEffect } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import * as api from '../../lib/api'
import type { PrInfo } from '../../lib/api'
import i18n from '../../i18n'
import { useChatPrefs } from '../../lib/chat-prefs'
import { isMain } from '../../lib/windowLabel'
import { isWorking, useApp } from '../../stores/app'
import { useFollowUps, waiting } from '../../stores/followUps'

/** How often they are read, and how long a project gh refused (not on GitHub, signed out) waits. */
const EVERY_MS = 60_000
const AFTER_ERROR_MS = 10 * 60_000

/** Each project's open pull requests, by branch. */
export const usePrs = create<{ byProject: Record<string, Record<string, PrInfo>> }>()(() => ({
  byProject: {}
}))

/** When a refused project may be asked again. */
const wait = new Map<string, number>()

/** Reads them for every project with a chat on a branch of its own. */
export async function refreshPrs(): Promise<void> {
  const projects = Object.entries(useApp.getState().sessions)
    .filter(([, list]) => list.some((s) => s.branch && s.archivedAt === null))
    .map(([id]) => id)
    .filter((id) => (wait.get(id) ?? 0) <= Date.now())
  await Promise.all(projects.map(readPrs))
}

/** Reads one project's. */
async function readPrs(id: string): Promise<void> {
  try {
    const list = await api.scmOpenPrs({ projectId: id })
    const prs = Object.fromEntries(list.map((x) => [x.branch, x.pr]))
    usePrs.setState((s) => ({ byProject: { ...s.byProject, [id]: prs } }))
    if (isMain && useChatPrefs.getState().archiveOnMerge) {
      await archiveMerged(id, prs)
    }
  } catch {
    wait.set(id, Date.now() + AFTER_ERROR_MS)
  }
}

/** The chats without an open pull request that were asked about: once is enough until one opens. */
const asked = new Set<string>()
/** The chats archived here before: one the user took back is left alone, also after a restart. */
const DONE_KEY = 'nexum.archivedOnMerge'

/** Archives the project's chats whose pull request was merged. */
async function archiveMerged(id: string, open: Record<string, PrInfo>): Promise<void> {
  const done: string[] = JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]')
  for (const chat of useApp.getState().sessions[id] ?? []) {
    if (!chat.branch || chat.archivedAt !== null || done.includes(chat.id)) {
      continue
    }
    if (open[chat.branch]) {
      asked.delete(chat.id)
      continue
    }
    /** One at work, or with messages to send, is looked at again in a minute. */
    const busy = () =>
      isWorking(useApp.getState(), chat) ||
      waiting(useFollowUps.getState().list, chat.id).length > 0
    if (asked.has(chat.id) || busy()) {
      continue
    }
    const pr = await api.scmPrInfo({ sessionId: chat.id })
    // A message may have been sent while gh answered.
    if (pr?.state === 'merged' && busy()) {
      continue
    }
    asked.add(chat.id)
    if (pr?.state !== 'merged') {
      continue
    }
    done.push(chat.id)
    localStorage.setItem(DONE_KEY, JSON.stringify(done))
    const archive = (archived: boolean) => useApp.getState().updateSession(chat.id, { archived })
    await archive(true)
    toast(i18n.t('chatMenu.mergedArchived', { title: chat.title }), {
      duration: 10_000,
      action: { label: i18n.t('rewind.undo'), onClick: () => void archive(false) }
    })
  }
}

/** Reads a project's if they never were: one without a chat on a branch is not refreshed. */
export function needPrs(id: string): void {
  if (!usePrs.getState().byProject[id] && (wait.get(id) ?? 0) <= Date.now()) {
    // Not asked again while this is on its way.
    wait.set(id, Date.now() + EVERY_MS)
    void readPrs(id)
  }
}

/** Keeps them fresh. Mounted once, in the shell. */
export function usePrRefresh(): void {
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') {
        void refreshPrs()
      }
    }
    // Startup work goes first.
    const first = setTimeout(tick, 5_000)
    const timer = setInterval(tick, EVERY_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [])
}

/** How many checks of a pull request failed. */
export const failedChecks = (pr: PrInfo | undefined) =>
  pr?.runs.filter((r) => r.state === 'failing').length ?? 0
