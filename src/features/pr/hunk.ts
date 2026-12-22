/** The end of a review comment's code: what the comment is about, as a small diff. */

/** The last `count` lines of `hunk` as a patch of its own, with their real numbers. */
export function tail(hunk: string, count: number): string {
  const [head = '', ...all] = hunk.split('\n')
  const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(head)
  const lines = all.filter((l) => l !== '' && !l.startsWith('\\'))
  const [cut, kept] = [lines.slice(0, -count), lines.slice(-count)]
  /** How many of `some` are on the side whose lines don't start with `other`. */
  const on = (some: string[], other: string) => some.filter((l) => !l.startsWith(other)).length
  const from = (n: string | undefined, other: string) => Number(n ?? 1) + on(cut, other)
  const old = `${from(at?.[1], '+')},${on(kept, '+')}`
  const now = `${from(at?.[2], '-')},${on(kept, '-')}`
  return `@@ -${old} +${now} @@\n${kept.join('\n')}\n`
}
