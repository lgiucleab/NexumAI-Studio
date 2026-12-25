/**
 * Settings → Sync and privacy: the same body as the Sync dialog, which follows
 * the sync state. While shown, the sync store treats it like the open dialog
 * (fresh status, fast pairing checks, the merge shown here).
 */
import { useEffect } from 'react'
import { useSync } from '../../../stores/sync'
import { SyncSettings } from '../../sync/SyncSettings'

/** The Sync and devices section; its steps are padded like a dialog, since the sync footers reach into that padding. */
export function SyncSection() {
  // Synced, it is rows like the rest of the page; the steps before that are a card.
  const ready = useSync(
    (s) => !s.stopped && !s.recoveryKey && !s.mergePairs?.length && !!s.status?.deviceReady
  )
  useEffect(() => {
    useSync.getState().setPageOpen(true)
    return () => useSync.getState().setPageOpen(false)
  }, [])
  return (
    <div className={ready ? undefined : 'overflow-hidden rounded-lg border border-border p-5'}>
      <SyncSettings />
    </div>
  )
}
