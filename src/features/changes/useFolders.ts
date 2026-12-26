/** The Files tab's folders: what each open one holds, read as it is opened (Phase 4 §6.5.5). */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from '../../lib/api'
import type { ApiError, FileEntry, GitTarget } from '../../lib/api'
import { toastError } from '../../lib/toast'

/** One visible row of the tree. */
export type TreeRow = { path: string; label: string; depth: number; folder: boolean; dim: boolean }

/** A path in a folder ('' is the project's own). */
export const inFolder = (folder: string, name: string) => (folder ? `${folder}/${name}` : name)

/** The folder a path is in ('' at the top). */
export const parentOf = (path: string) => path.slice(0, Math.max(path.lastIndexOf('/'), 0))

/** A path's last name. */
export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The open folders' rows in tree order: in each, folders first, then files, by name. */
export function treeRows(folders: ReadonlyMap<string, FileEntry[]>, open: ReadonlySet<string>) {
  const walk = (folder: string, depth: number): TreeRow[] =>
    [...(folders.get(folder) ?? [])]
      .sort((a, b) => Number(b.isFolder) - Number(a.isFolder) || a.name.localeCompare(b.name))
      .flatMap((e) => {
        const path = inFolder(folder, e.name)
        const row = { path, label: e.name, depth, folder: e.isFolder, dim: e.ignored }
        return e.isFolder && open.has(path) ? [row, ...walk(path, depth + 1)] : [row]
      })
  return walk('', 0)
}

/**
 * The folders of one target (fixed for the component's life). `changed` is any text that changes
 * when git sees the files change; the open folders are read again then, and when the window is
 * looked at again.
 */
export function useFolders(target: GitTarget, changed: string) {
  const [folders, setFolders] = useState<ReadonlyMap<string, FileEntry[]>>(new Map())
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [failed, setFailed] = useState<ApiError | null>(null)
  // The latest set, for a reload that starts from an event.
  const opened = useRef(open)
  const where = useRef(target)

  /** Reads folders again; one that is gone closes. */
  const read = useCallback(async (paths: string[]) => {
    const lists = await Promise.all(
      paths.map((p) =>
        api.filesList(where.current, p).then(
          (list) => [p, list] as const,
          (e: ApiError) => {
            if (p === '') {
              setFailed(e)
            }
            return [p, null] as const
          }
        )
      )
    )
    setFolders((before) => {
      const next = new Map(before)
      for (const [p, list] of lists) {
        if (list) {
          next.set(p, list)
        } else {
          next.delete(p)
        }
      }
      return next
    })
  }, [])

  /** Reads every folder on screen again. */
  const reload = useCallback(() => read(['', ...opened.current]), [read])

  /** Opens or closes folders. */
  const setOpenFolders = useCallback((next: ReadonlySet<string>) => {
    opened.current = next
    setOpen(next)
  }, [])

  /** Opens a folder, with the ones it is in. */
  const show = useCallback(
    async (path: string) => {
      const next = new Set(opened.current)
      for (let p = path; p; p = parentOf(p)) {
        next.add(p)
      }
      setOpenFolders(next)
      await reload()
    },
    [reload, setOpenFolders]
  )

  /** Opens a closed folder, closes an open one. */
  const toggle = useCallback(
    (path: string) => {
      const next = new Set(opened.current)
      if (next.delete(path)) {
        return setOpenFolders(next)
      }
      next.add(path)
      setOpenFolders(next)
      read([path]).catch(toastError)
    },
    [read, setOpenFolders]
  )

  useEffect(() => {
    void reload()
    const again = () => void reload()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [reload, changed])

  return { folders, open, failed, reload, show, toggle }
}
