/**
 * The Source Control tree view (Orca's `source-control-tree.ts`): folders
 * first, then files, by name; a folder whose only child is one folder joins it
 * ("features/scm"), so deep single paths take one row.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** A folder (with every file path under it, for its actions) or a file. */
export type ScmNode =
  | { kind: 'dir'; name: string; path: string; files: string[]; children: ScmNode[] }
  | { kind: 'file'; name: string; path: string }

type Dir = Extract<ScmNode, { kind: 'dir' }>

/** Builds the tree from repository-relative paths. */
export function scmTree(paths: string[]): ScmNode[] {
  const root: Dir = { kind: 'dir', name: '', path: '', files: [], children: [] }
  for (const path of paths) {
    // Git lists a repository inside this one as "folder/": its row is that folder's name.
    const parts = path.replace(/\/$/, '').split('/')
    let dir = root
    parts.slice(0, -1).forEach((name, i) => {
      dir.files.push(path)
      let next = dir.children.find((c): c is Dir => c.kind === 'dir' && c.name === name)
      if (!next) {
        next = { kind: 'dir', name, path: parts.slice(0, i + 1).join('/'), files: [], children: [] }
        dir.children.push(next)
      }
      dir = next
    })
    dir.files.push(path)
    dir.children.push({ kind: 'file', name: parts.at(-1)!, path })
  }
  return finish(root.children)
}

/** Sorts each level and joins single-folder chains. */
function finish(nodes: ScmNode[]): ScmNode[] {
  return nodes
    .map((n) => {
      if (n.kind === 'file') {
        return n
      }
      let d = n
      while (d.children.length === 1 && d.children[0].kind === 'dir') {
        const only = d.children[0]
        d = { ...only, name: `${d.name}/${only.name}` }
      }
      return { ...d, children: finish(d.children) }
    })
    .toSorted(
      (a, b) =>
        Number(a.kind === 'file') - Number(b.kind === 'file') ||
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    )
}
