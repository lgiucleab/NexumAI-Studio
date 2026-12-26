/**
 * File paths in a terminal's output as links: ⌘-click (Ctrl elsewhere) opens the file at its line,
 * as in Orca.
 */
import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { isMac } from '../platform'

/** A path found on a line: in the folder, with the part of the line it covers. */
export type FoundPath = { path: string; line?: number; column?: number; from: number; to: number }

/** Where links of one terminal lead: its folder, whether a file is there, and what opens it. */
export type PathTarget = {
  root: () => string | null
  exists: (path: string) => Promise<boolean>
  open: (path: string, line?: number, column?: number) => void
}

/** Each shown terminal's, by its key: the view sets it, the registry's links ask it. */
export const pathTargets = new Map<string, PathTarget>()

/** A run of path letters that ends in an extension, then maybe `:line` and `:column`. */
const PATH =
  /(?<![\w@./\\:-])((?:[\w.@+-]*\/)*[\w@+-][\w.@+-]*\.[A-Za-z]\w{0,9})(?::(\d+))?(?::(\d+))?/g
/** The most paths looked up on one line. */
const MOST = 10

/** The paths of files in `root` that `line` names. */
export function pathsIn(line: string, root: string): FoundPath[] {
  const base = `${root.replace(/\/+$/, '')}/`
  return [...line.matchAll(PATH)].flatMap((m) => {
    let path = m[1]
    if (path.startsWith('/')) {
      if (!path.startsWith(base)) {
        return []
      }
      path = path.slice(base.length)
    }
    path = path.replace(/^(\.\/)+/, '')
    if (path.split('/').includes('..') || /^v?\d+(\.\d+)*$/.test(path)) {
      return []
    }
    return {
      path,
      line: m[2] ? Number(m[2]) : undefined,
      column: m[3] ? Number(m[3]) : undefined,
      from: m.index,
      to: m.index + m[0].length
    }
  })
}

/**
 * The links xterm asks for as the pointer gets to a line.
 * shortcut: one row at a time, so a path the terminal wrapped is no link, and a wide character
 * before a path moves its underline; join wrapped rows when that is missed.
 */
export function pathLinks(term: Terminal, target: () => PathTarget | undefined): ILinkProvider {
  return {
    provideLinks(y, done) {
      const to = target()
      const root = to?.root()
      const line = term.buffer.active.getLine(y - 1)?.translateToString(true)
      if (!to || !root || !line) {
        return done(undefined)
      }
      const found = pathsIn(line, root).slice(0, MOST)
      void Promise.all(found.map((p) => to.exists(p.path).catch(() => false))).then((there) => {
        const links = found
          .filter((_, i) => there[i])
          .map((p): ILink => ({
            range: { start: { x: p.from + 1, y }, end: { x: p.to, y } },
            text: line.slice(p.from, p.to),
            activate: (e) => {
              if (isMac ? e.metaKey : e.ctrlKey) {
                to.open(p.path, p.line, p.column)
              }
            }
          }))
        done(links.length > 0 ? links : undefined)
      })
    }
  }
}
