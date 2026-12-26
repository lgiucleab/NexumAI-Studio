/**
 * The repositories of a project folder that holds several (Phase 4 §6.1.8, task folders):
 * which ones a draft's chat gets a worktree of, and what each starts from.
 */
import type { ProjectRepo, RepoSettings } from '../../lib/api'
import type { WorktreeChoice } from '../../stores/app'

/** One repository in the composer. */
export type RepoRow = {
  name: string
  on: boolean
  /** The base picked in this draft; null = the usual one. */
  base: string | null
  /** The label of what its worktree starts from. */
  from: string
  /** What `null` stands for: its label and, when it is a branch, its full ref. */
  usual: string
  usualRef: string | null
  /** False without a commit: there is nothing to make a worktree of. */
  usable: boolean
}

/** A base as shown: a ref without its `refs/…/`, a commit shortened. */
export function baseLabel(base: string): string {
  const ref = /^refs\/(?:heads|remotes)\/(.+)$/.exec(base)
  return ref ? ref[1] : base.slice(0, 7)
}

/** A draft's repositories: as ticked in it, else as Settings says. One is always on. */
export function repoRows(
  repos: ProjectRepo[] = [],
  settings: RepoSettings[] = [],
  choice: WorktreeChoice | null
): RepoRow[] {
  const rows = repos.map((r) => {
    const picked = choice?.repos?.[r.name]
    const unticked = settings.some((s) => s.name === r.name && s.unticked)
    const usual = r.base ? baseLabel(r.base) : (r.branch ?? 'HEAD')
    const base = picked?.base ?? null
    return {
      name: r.name,
      on: r.hasCommits && (picked?.on ?? !unticked),
      base,
      from: base ? baseLabel(base) : usual,
      usual,
      usualRef: r.base ?? (r.branch && `refs/heads/${r.branch}`),
      usable: r.hasCommits
    }
  })
  const first = rows.find((r) => r.usable)
  if (first && !rows.some((r) => r.on)) {
    first.on = true
  }
  return rows
}

/** `settings` with a change to the repository `name`. */
export function withRepo(
  settings: RepoSettings[],
  name: string,
  change: Partial<RepoSettings>
): RepoSettings[] {
  const old = settings.find((s) => s.name === name)
  const usual = { name, unticked: false, remote: null, baseRef: null }
  return [...settings.filter((s) => s.name !== name), { ...usual, ...old, ...change }]
}
