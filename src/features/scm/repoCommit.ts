/**
 * What one commit over several repositories takes (Phase 4 §6.1.8, Orca's task folders): once
 * anything is staged only that, else the ticked files. A repository with conflicts is left out.
 */
import type { ChangedFile } from '../../lib/api'

/** A repository's changed files. */
export type RepoFiles = { name: string; files: ChangedFile[] }

/** One repository's commit: the files to stage first (none = what is staged already). */
export type RepoCommit = { name: string; stage: string[] }

/** A file's key in the set of files left out. */
export const fileKey = (repo: string, path: string) => `${repo}/${path}`

/** Whether a file has conflicts to resolve first. */
export const conflicted = (f: ChangedFile) => f.code === 'U'

/** The commits to make, without the files in `left`. */
export function commitPlan(
  repos: RepoFiles[],
  left: Set<string>
): { staged: boolean; commits: RepoCommit[] } {
  const staged = repos.some((r) => r.files.some((f) => f.index))
  const commits = repos.flatMap(({ name, files }) => {
    const takes = files.filter(
      (f) => (staged ? f.index : f.work) && !left.has(fileKey(name, f.path))
    )
    if (takes.length === 0 || files.some(conflicted)) {
      return []
    }
    return [{ name, stage: staged ? [] : takes.map((f) => f.path) }]
  })
  return { staged, commits }
}
