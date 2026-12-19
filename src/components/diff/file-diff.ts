/**
 * Nexum's patches (headerless chat edit hunks, review chunks) as @pierre/diffs' file model.
 * Only the lazily loaded diff view imports it, so the library stays out of the main bundle.
 */
import { processFile, type FileDiffMetadata } from '@pierre/diffs'

let nextKey = 0

/** `unified` as the library's file diff named `path`, or null when it holds no hunk. */
export function toFileDiff(path: string, unified: string): FileDiffMetadata | null {
  // The parser reads a leading hunk as the file header unless real headers come first (Orca).
  const text = unified.startsWith('--- ') ? unified : `--- a/${path}\n+++ b/${path}\n${unified}`
  const parsed = processFile(text.endsWith('\n') ? text : `${text}\n`, {
    cacheKey: `nexum-diff:${nextKey++}`
  })
  return parsed && parsed.hunks.length > 0 ? { ...parsed, name: path } : null
}
