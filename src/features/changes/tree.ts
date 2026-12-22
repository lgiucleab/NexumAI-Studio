/** Git's status codes as the Files tab's letters. */

/** One letter for a porcelain status code: "??" (untracked) and conflicts show as U. */
export function statusLetter(code: string): string {
  if (code === '??') {
    return 'U'
  }
  return code.replace(/ /g, '')[0] ?? ''
}

/** The letter of each changed file, and of the folders it is in: U where all is new, else M. */
export function statusLetters(files: { path: string; code: string }[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const f of files) {
    const letter = statusLetter(f.code)
    out.set(f.path, letter)
    const mark = letter === 'U' || letter === 'A' ? 'U' : 'M'
    for (let i = f.path.lastIndexOf('/'); i > 0; i = f.path.lastIndexOf('/', i - 1)) {
      const folder = f.path.slice(0, i)
      out.set(folder, out.has(folder) && out.get(folder) !== mark ? 'M' : mark)
    }
  }
  return out
}
