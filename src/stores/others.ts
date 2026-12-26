/**
 * Worktrees made by other tools (Phase 4 §6.1.9): each project's, and which ones the sidebar
 * shows. All are hidden until "Show", or until their tool is on in Settings. Kept on this device.
 */
import { create } from 'zustand'
import * as api from '../lib/api'
import type { OtherWorktree } from '../lib/api'

/** The tools told apart, in the order they are listed. */
export const SOURCES: OtherWorktree['source'][] = ['claude', 'gsd', 'other']

/** What was chosen: per worktree (by its path), and for a tool's others. */
type Shown = {
  paths: Record<string, boolean>
  sources: Partial<Record<OtherWorktree['source'], boolean>>
}

const KEY = 'nexum.otherWorktrees'

/** The saved choices; none when there are none or they can't be read. */
function saved(): Shown {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return { paths: v?.paths ?? {}, sources: v?.sources ?? {} }
  } catch {
    return { paths: {}, sources: {} }
  }
}

/** The store. */
type Others = Shown & {
  /** By project, once read. */
  lists: Record<string, OtherWorktree[]>
  load(projectId: string): Promise<void>
  /** Shows or hides one worktree. */
  show(path: string, on: boolean): void
  /** Shows or hides a tool's worktrees that have no choice of their own. */
  showSource(source: OtherWorktree['source'], on: boolean): void
}

export const useOthers = create<Others>()((set, get) => {
  /** Applies a change to the choices and keeps it. */
  const keep = (change: Partial<Shown>) => {
    set(change)
    const { paths, sources } = get()
    localStorage.setItem(KEY, JSON.stringify({ paths, sources }))
  }
  return {
    ...saved(),
    lists: {},
    async load(projectId) {
      // A list in the sidebar is not worth an error: unknown shows as nothing.
      const list = await api.projectsOtherWorktrees(projectId).catch(() => [])
      set((s) => ({ lists: { ...s.lists, [projectId]: list } }))
    },
    show: (path, on) => keep({ paths: { ...get().paths, [path]: on } }),
    showSource: (source, on) => keep({ sources: { ...get().sources, [source]: on } })
  }
})

/** Whether the sidebar shows a worktree. */
export const isShown = (s: Shown, w: OtherWorktree) =>
  s.paths[w.path] ?? s.sources[w.source] ?? false
