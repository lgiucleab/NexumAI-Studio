/**
 * The Source Control panel's rows as one flat list, so one windowed list holds
 * both sections (Changes, then Staged) in list or tree view; and the kind of
 * a failed commit for the failure card's pill.
 */
import type { ChangedFile } from '../../lib/api'
import { scmTree, type ScmNode } from './tree'

/** Which side a row acts on. */
export type Section = 'changes' | 'staged'

/** A section header (with every path in it, for its "all" actions), a folder, or a file. */
export type ScmRow =
  | { kind: 'header'; key: string; section: Section; paths: string[] }
  | {
      kind: 'dir'
      key: string
      section: Section
      name: string
      path: string
      paths: string[]
      depth: number
    }
  | { kind: 'file'; key: string; section: Section; name: string; file: ChangedFile; depth: number }

/**
 * The visible rows. `collapsed` holds section names and `<section>:<folder>` keys.
 */
export function scmRows(
  files: ChangedFile[],
  view: 'list' | 'tree',
  collapsed: Set<string>
): ScmRow[] {
  const rows: ScmRow[] = []
  const sides: [Section, ChangedFile[]][] = [
    ['changes', files.filter((f) => f.work)],
    ['staged', files.filter((f) => f.index)]
  ]
  for (const [section, list] of sides) {
    if (list.length === 0) {
      continue
    }
    rows.push({ kind: 'header', key: section, section, paths: list.map((f) => f.path) })
    if (collapsed.has(section)) {
      continue
    }
    const byPath = new Map(list.map((f) => [f.path, f]))
    if (view === 'list') {
      for (const file of list) {
        rows.push({
          kind: 'file',
          key: `${section}:${file.path}`,
          section,
          name: file.path.split('/').at(-1)!,
          file,
          depth: 0
        })
      }
      continue
    }
    const walk = (nodes: ScmNode[], depth: number) => {
      for (const n of nodes) {
        const key = `${section}:${n.path}`
        if (n.kind === 'file') {
          rows.push({ kind: 'file', key, section, name: n.name, file: byPath.get(n.path)!, depth })
          continue
        }
        rows.push({ kind: 'dir', key, section, name: n.name, path: n.path, paths: n.files, depth })
        if (!collapsed.has(key)) {
          walk(n.children, depth + 1)
        }
      }
    }
    walk(scmTree(list.map((f) => f.path)), 0)
  }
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
