/**
 * Keeps the app from getting slow to open: compares the compressed size of the scripts a built page
 * loads first with its limit in `size-limits.json`, and fails when one is over 5% more. A page that
 * must grow gets a new limit in the same pull request. Run as `bun scripts/check-size.ts`, after
 * `bun run build` and `bun run build:mobile`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import limits from './size-limits.json'

/** Compressed bytes of the scripts that the page in `dir`, served at `base`, asks for. */
export function firstLoad(dir: string, base: string): number {
  const page = readFileSync(join(dir, 'index.html'), 'utf8')
  return [...page.matchAll(/(?:src|href)="([^"]+\.js)"/g)]
    .map(([, url]) => gzipSync(readFileSync(join(dir, url.slice(base.length)))).length)
    .reduce((sum, size) => sum + size, 0)
}

/** Why `size` is too much for `dir`, or null while it is within 5% of `limit`. */
export function tooBig(dir: string, size: number, limit: number): string | null {
  return size <= limit * 1.05
    ? null
    : `${dir}: the first load is ${size} bytes compressed, over the limit of ${limit}. Load the new code later, or raise the limit in scripts/size-limits.json.`
}

if (import.meta.main) {
  for (const { dir, base, limit } of limits) {
    if (!existsSync(join(dir, 'index.html'))) {
      throw new Error(`${dir} is not built`)
    }
    const size = firstLoad(dir, base)
    const problem = tooBig(dir, size, limit)
    if (problem) {
      console.error(problem)
      process.exitCode = 1
    } else {
      console.log(`${dir}: ${size} of ${limit} bytes`)
    }
  }
}
