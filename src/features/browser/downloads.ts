/** The downloads of the Browser's pages, as the backend reports them, until dismissed. */
import { create } from 'zustand'
import { browserDownload, type ApiError, type BrowserDownload } from '../../lib/api'
import * as s from '../../lib/bindings.zod'
import { listenTo } from '../../lib/ipc'
import { toastError } from '../../lib/toast'

/** Every listed download, oldest first. */
export const useDownloads = create<{ rows: BrowserDownload[] }>()(() => ({ rows: [] }))

/** Whether two reports are about one download. Refused ones never got an id: one row a tab. */
const same = (a: BrowserDownload, b: BrowserDownload) => a.id === b.id && a.tab === b.tab

/** Cancels, opens or shows `row`; `dismiss` also takes it off the list. */
export function actOnDownload(
  row: BrowserDownload,
  action: Parameters<typeof browserDownload>[1]
): void {
  if (action === 'dismiss') {
    useDownloads.setState(({ rows }) => ({ rows: rows.filter((r) => !same(r, row)) }))
  }
  browserDownload(row.id, action).catch((e: ApiError) => toastError(e))
}

/** Drops the downloads of tabs that are gone: only `tabs` are left. */
export function forgetDownloads(tabs: Set<string>): void {
  if (useDownloads.getState().rows.some((r) => !tabs.has(r.tab))) {
    useDownloads.setState(({ rows }) => ({ rows: rows.filter((r) => tabs.has(r.tab)) }))
  }
}

/** Follows every page's downloads. Started once, from `App`; returns the stop. */
export function watchDownloads(): () => void {
  const off = listenTo('browser://download', s.browserDownloadSchema, (row) =>
    useDownloads.setState(({ rows }) => ({
      rows: rows.some((r) => same(r, row))
        ? rows.map((r) => (same(r, row) ? row : r))
        : [...rows, row]
    }))
  )
  return () => void off.then((f) => f())
}
