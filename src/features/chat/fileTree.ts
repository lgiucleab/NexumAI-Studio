/** The files a turn changed, as folders, and paths told from the project's folder. */
import type { ChangedFile } from './transcript'

/** One row of the tree: a folder, or a `file`. `id` is its path, the same on every draw;
 * `above`: the folder it is in, with a last `/`. */
export type TreeRow = {
  id: string
  above: string
  name: string
  depth: number
  file?: ChangedFile
}

type Folder = { folders: Map<string, Folder>; files: [string, ChangedFile][] }

const slashes = (path: string) => path.replaceAll('\\', '/')

/** `path` from `root`, with `/`; null when it is outside. A relative path is inside. */
export function relativePath(root: string | undefined, path: string): string | null {
  const [from, to] = [slashes(root ?? '').replace(/\/$/, ''), slashes(path)]
  if (from && to.startsWith(`${from}/`)) {
    return to.slice(from.length + 1)
  }
  return /^(?:\/|\w:)/.test(to) ? null : to
}

/** The rows, folders before files. A file outside `root` counts from what all of them share. */
export function treeRows(files: ChangedFile[], root?: string): TreeRow[] {
  let paths = files.map((f) => relativePath(root, f.path))
  if (paths.includes(null)) {
    const all = files.map((f) => slashes(f.path).split('/'))
    let shared = 0
    while (all.every((p) => shared < p.length - 1 && p[shared] === all[0][shared])) {
      shared++
    }
    paths = all.map((p) => p.slice(shared).join('/'))
  }
  const top: Folder = { folders: new Map(), files: [] }
  files.forEach((file, i) => {
    const parts = (paths[i] ?? '').split('/')
    const name = parts.pop() ?? ''
    let at = top
    for (const part of parts) {
      const next = at.folders.get(part) ?? { folders: new Map(), files: [] }
      at.folders.set(part, next)
      at = next
    }
    at.files.push([name, file])
  })

  const rows: TreeRow[] = []
  const byName = (a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0])
  const walk = (folder: Folder, depth: number, above: string) => {
    for (let [name, inner] of [...folder.folders].sort(byName)) {
      while (inner.files.length === 0 && inner.folders.size === 1) {
        const [[next, deeper]] = inner.folders
        name += `/${next}`
        inner = deeper
      }
      rows.push({ id: above + name, above, name, depth })
      walk(inner, depth + 1, `${above}${name}/`)
    }
    for (const [name, file] of folder.files.sort(byName)) {
      rows.push({ id: file.path, above, name, depth, file })
    }
  }
  walk(top, 0, '')
  return rows
}
