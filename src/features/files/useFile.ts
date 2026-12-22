/** An open file's buffer (Phase 4 §6.5.1), followed while it is on screen. */
import { useEffect, useState } from 'react'
import type { GitTarget } from '../../lib/api'
import { bufferKey, checkDisk, openBuffer, useBuffers, type FileBuffer } from './buffers'

/** How often a file on screen is read again: agents write files while the user looks at them. */
const CHECK_MS = 2000

/** The file's buffer: undefined while it is read, null when it can't be shown as text. */
export function useFile(target: GitTarget, path: string, wanted: boolean) {
  const key = bufferKey(target, path)
  const buffer = useBuffers((s): FileBuffer | undefined => s.files[key])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!wanted) {
      return
    }
    let live = true
    openBuffer(target, path).then(
      () => live && setFailed(false),
      () => live && setFailed(true)
    )
    const check = () => document.visibilityState === 'visible' && void checkDisk(key)
    const timer = setInterval(check, CHECK_MS)
    window.addEventListener('focus', check)
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
    // `target` is the same folder as long as the key is.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key, wanted])
  return { key, buffer: buffer ?? (failed ? null : undefined) }
}
