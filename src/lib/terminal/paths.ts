/** Paths a file drop types into a terminal (spec Phase 3 item 12). */

/** `path` quoted for the shell: single quotes on macOS and Linux, double quotes on Windows. */
export function quotePath(path: string, windows: boolean): string {
  // A Windows path can't hold `"`; a POSIX one can hold `'`, which closes, escapes and reopens.
  return windows ? `"${path}"` : `'${path.replaceAll("'", `'\\''`)}'`
}

/** A project-relative path (always `/`) under `root`, with the root's own separator. */
export function absolutePath(root: string, rel: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}`
}
