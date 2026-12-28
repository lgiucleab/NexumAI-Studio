/**
 * The open pull requests of the projects on screen, by branch, for the red chip on a chat's row
 * (Phase 4 §6.4.1). One `gh` call per project a minute while the window is visible.
 */
import { useEffect } from 'react'
import { create } from 'zustand'
import * as api from '../../lib/api'
import type { PrInfo } from '../../lib/api'
import { useApp } from '../../stores/app'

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
  } catch {
    wait.set(id, Date.now() + AFTER_ERROR_MS)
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
