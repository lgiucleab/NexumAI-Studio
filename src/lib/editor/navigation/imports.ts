/**
 * Which file an import points at (Phase 4 §6.5.2). One rule for every language: the import's path
 * and the file's path end the same way. Relative paths are followed exactly.
 */

/** A path's parts without its extension, and without the file that stands for its folder. */
function parts(path: string): string[] {
  const out = path.replace(/(\.d)?\.[^./]+$/, '').split('/')
  return /^(index|mod|__init__|main|lib)$/.test(out.at(-1) ?? '') && out.length > 1
    ? out.slice(0, -1)
    : out
}

/** `path` with its `.` and `..` followed, from the folder of `from`; null when it leaves the project. */
function follow(path: string, from: string): string | null {
  const at = from.split('/').slice(0, -1)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (at.length === 0) {
        return null
      }
      at.pop()
    } else if (part !== '.' && part !== '') {
      at.push(part)
    }
  }
  return at.join('/')
}

/** How many parts two paths share at their end. */
function sameEnd(a: string[], b: string[]): number {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) {
    n++
  }
  return n
}

/** How well `file` fits a module path written in `from`: 0 for not at all. */
function fit(module: string, from: string, file: string): number {
  if (/^\.{1,2}\//.test(module) || module === '.' || module === '..') {
    const to = follow(module, from)
    const target = to === null ? null : to.replace(/\.(c|m)?(j|t)sx?$/, '')
    return target !== null && (parts(file).join('/') === target || file === to) ? 1000 : 0
  }
  const path = module
    .replace(/\.[ch](pp|xx)?$/, '')
    .split(/[/.:\\]+/)
    .filter((p) => p && !/^(@|~|crate|self|super)$/.test(p))
  const at = parts(file)
  // `a.b.C` may name a file, a thing in the file `a.b`, or a thing in the folder `a/b`.
  const ways: [string[], string[]][] = [
    [path, at],
    [path.slice(0, -1), at],
    [path, at.slice(0, -1)]
  ]
  // Two parts must fit, or all of a shorter path: `user` alone says little of `views/user.py`.
  return Math.max(
    ...ways.map(([a, b]) => {
      const n = sameEnd(a, b)
      return n >= Math.min(2, a.length) ? n : 0
    })
  )
}

/** The module paths an import statement holds: its strings, else its dotted names. */
function modules(statement: string): string[] {
  const strings = [...statement.matchAll(/["'`<]([^"'`<>\s]+)["'`>]/g)].map((m) => m[1]!)
  return strings.length > 0
    ? strings
    : [...statement.matchAll(/[A-Za-z_][\w]*(?:(?:\.|::|\\)[A-Za-z_]\w*)*/g)].map((m) => m[0])
}

/** How well `file` fits what these import statements of `from` name; 0 for not at all. */
export function importMatch(statements: string[], from: string, file: string): number {
  return Math.max(0, ...statements.flatMap(modules).map((m) => fit(m, from, file)))
}

/** The path string under a 1-based column of an import line, or null. */
export function importSpecifierAt(line: string, column: number): string | null {
  if (
    !/^\s*(import|export|from|require|include|#\s*include|use|\})|\b(require|import)\s*\(|\bfrom\s/.test(
      line
    )
  ) {
    return null
  }
  for (const m of line.matchAll(/["'<]([^"'<>\s]+)["'>]/g)) {
    if (column > m.index && column <= m.index + m[0].length) {
      return m[1]!
    }
  }
  return null
}

/** The project file a module path means, or null for a package or when it isn't clear. */
export function moduleFile(module: string, from: string, files: string[]): string | null {
  const fits = files
    .map((file) => ({ file, n: file === from ? 0 : fit(module, from, file) }))
    .filter((f) => f.n > 0)
    .sort((a, b) => b.n - a.n || a.file.length - b.file.length)
  const [first, second] = fits
  return first && (first.n === 1000 || first.n !== second?.n) ? first.file : null
}
