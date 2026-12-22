/** Every file git knows of in a folder, for the Files tab's filter and count. */
import { useEffect, useState } from 'react'
import * as api from '../../lib/api'
import type { GitTarget } from '../../lib/api'

/** The list, read again when `changed` does: undefined while it is read, null outside git. */
export function useFileList(target: GitTarget, changed: string) {
  const [files, setFiles] = useState<string[] | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    api.gitFiles(target).then(
      (list) => live && setFiles(list),
      () => live && setFiles(null)
    )
    return () => {
      live = false
    }
    // `target` is fixed for the component that uses this (it's keyed by it).
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [changed])
  return files
}
