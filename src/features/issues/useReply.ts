/** Something read from the backend for the Tasks page: its reply, its error, and reading it again. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiError } from '../../lib/api'

/** A reply as it stands. */
export type Reply<T> = {
  /** null until the first reply for `key`. */
  data: T | null
  error: ApiError | null
  loading: boolean
  reload: () => void
}

/**
 * Runs `load` now and whenever `key` changes; a late answer for an older key is dropped.
 * `reload` keeps what is shown until the new answer is there.
 */
export function useReply<T>(key: string, load: () => Promise<T>): Reply<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: ApiError | null }>({
    key: '',
    data: null,
    error: null
  })
  const [round, setRound] = useState(0)
  const [busy, setBusy] = useState(true)
  const latest = useRef(load)
  latest.current = load
  useEffect(() => {
    let current = true
    setBusy(true)
    latest
      .current()
      .then(
        (data) => current && setState({ key, data, error: null }),
        (error: ApiError) => current && setState({ key, data: null, error })
      )
      .finally(() => current && setBusy(false))
    return () => {
      current = false
    }
  }, [key, round])
  const reload = useCallback(() => setRound((n) => n + 1), [])
  const here = state.key === key
  return {
    data: here ? state.data : null,
    error: here ? state.error : null,
    loading: busy || !here,
    reload
  }
}
