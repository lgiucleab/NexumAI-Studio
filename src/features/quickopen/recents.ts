/** The files opened lately in each folder, on this device, for Quick Open. */
import { focusedContent, targetKey, useApp } from '../../stores/app'

const KEY = 'nexum.fileRecents'
/** How many are kept, all folders together. */
const KEEP = 200

/** Every recent file as `[folder, path]`, newest first. */
function load(): [string, string][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((r) => Array.isArray(r) && r.length === 2) : []
  } catch {
    return []
  }
}

/** A folder's recent files, newest first. */
export const recentFiles = (folder: string) =>
  load().flatMap(([key, path]) => (key === folder ? [path] : []))

/** Notes each file as its tab comes to the front; returns the unsubscribe. */
export function trackFiles(): () => void {
  let last = ''
  return useApp.subscribe((s) => {
    const c = focusedContent(s)
    const now = c?.kind === 'preview' ? `${targetKey(c.target)}|${c.path}` : last
    if (now !== last && c?.kind === 'preview') {
      last = now
      const key = targetKey(c.target)
      const rest = load().filter(([k, path]) => k !== key || path !== c.path)
      localStorage.setItem(KEY, JSON.stringify([[key, c.path], ...rest].slice(0, KEEP)))
    }
  })
}
