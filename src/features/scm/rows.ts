/**
 * The Changes panel's files as one flat list, so one windowed list holds them in list or tree
 * view; whether each goes into the next save; and the kind of a failed commit for the failure
 * card's pill.
 */
import type { ChangedFile } from '../../lib/api'
import { scmTree, type ScmNode } from './tree'

/** A folder (with every path in it), or a file. */
export type ScmRow =
  | { kind: 'dir'; key: string; name: string; path: string; paths: string[]; depth: number }
  | { kind: 'file'; key: string; name: string; file: ChangedFile; depth: number }

/** A check box: in, out, or in part. */
export type Tick = boolean | 'indeterminate'

/**
 * Whether a file goes into the next save. Every file does but those in `left`; once git has
 * something staged (`staged`), what is staged does, and a file edited since only in part.
 */
export function tickOf(file: ChangedFile, staged: boolean, left: Set<string>): Tick {
  if (!staged) {
    return !left.has(file.path)
  }
  return !file.index ? false : file.work ? 'indeterminate' : true
}

/** The box over several files. */
export function tickAll(ticks: Tick[]): Tick {
  return ticks.every((x) => x === true) ? true : ticks.some((x) => x !== false) && 'indeterminate'
}

/** A file's name; git lists a repository inside this one as "folder/", which has one too. */
export const nameOf = (path: string) => path.replace(/\/$/, '').split('/').at(-1)!

/** The visible rows. `collapsed` holds the paths of the folded folders. */
export function scmRows(
  files: ChangedFile[],
  view: 'list' | 'tree',
  collapsed: Set<string>
): ScmRow[] {
  const row = (name: string, file: ChangedFile, depth: number): ScmRow => ({
    kind: 'file',
    key: file.path,
    name,
    file,
    depth
  })
  if (view === 'list') {
    return files.map((f) => row(nameOf(f.path), f, 0))
  }
  const rows: ScmRow[] = []
  const byPath = new Map(files.map((f) => [f.path, f]))
  const walk = (nodes: ScmNode[], depth: number) => {
    for (const n of nodes) {
      if (n.kind === 'file') {
        rows.push(row(n.name, byPath.get(n.path)!, depth))
        continue
      }
      // A folder's key can't be a file's: one of the two would be gone.
      const key = `${n.path}/`
      rows.push({ kind: 'dir', key, name: n.name, path: n.path, paths: n.files, depth })
      if (!collapsed.has(n.path)) {
        walk(n.children, depth + 1)
      }
    }
  }
  walk(scmTree(files.map((f) => f.path)), 0)
  return rows
}

/** Lint tools named in a failed commit's output, or a hook; null for other failures. */
export function failureKind(text: string): 'lint' | 'hook' | null {
  if (/\b(eslint|oxlint|biome|prettier|ruff|flake8|stylelint|rubocop|clippy|lint)\b/i.test(text)) {
    return 'lint'
  }
  return /\bhook\b/i.test(text) ? 'hook' : null
}

/** A refusal by the server or the network, whatever else the output says. */
const REMOTE =
  /authentication failed|repository not found|not a git repository|does not appear to be a git repository|permission denied|protected branch|pre-receive hook declined|non-fast-forward|fetch first|updates were rejected|stale info|submodule|unable to access|could not resolve host|network is unreachable|connection timed out|failed to connect|rpc failed|remote end hung up/i

/**
 * Whether a push failed in a hook on this computer, which an agent can fix.
 * Ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
export function isPushHookFailure(text: string): boolean {
  if (REMOTE.test(text)) {
    return false
  }
  return (
    /hook declined to push|\b(?:pre-push|prepush)\b/i.test(text) ||
    (/\b(?:husky|lint-staged|lefthook|eslint|oxlint|lint)\b/i.test(text) &&
      /\b(?:failed to push|git push)\b/i.test(text))
  )
}
