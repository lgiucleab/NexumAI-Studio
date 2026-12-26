/** Worktree cleanup's dialogs, mounted once and opened through the cleanup store. */
import { useCleanup } from '../../stores/cleanup'
import { BranchesKept } from './BranchesKept'
import { CleanupDialog } from './CleanupDialog'

/** Whichever dialog is open. */
export function CleanupDialogs() {
  const scope = useCleanup((s) => s.scope)
  const kept = useCleanup((s) => s.kept)
  return (
    <>
      {scope !== undefined && <CleanupDialog projectId={scope} />}
      {kept && <BranchesKept kept={kept} />}
    </>
  )
}
