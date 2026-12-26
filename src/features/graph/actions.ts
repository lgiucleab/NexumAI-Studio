/** What can be done from a commit of the Git graph, and what it says when it is done. */
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import * as api from '../../lib/api'
import type { ApiError, GitTarget, GraphAction, GraphCommit } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'

/** The start of a commit's id, as git shows it. */
export const short = (id: string) => id.slice(0, 7)

/** What it says once done. */
function done(t: TFunction, commit: GraphCommit, action: GraphAction): string {
  const id = short(commit.id)
  switch (action.kind) {
    case 'checkOut':
      return t('graph.checkedOut', { name: id })
    case 'switch':
      return t('graph.checkedOut', { name: action.name })
    case 'branch':
      return t('graph.branchMade', { name: action.name, id })
    case 'cherryPick':
      return t('graph.picked', { id })
    case 'revert':
      return t('graph.reverted', { id })
  }
}

/** Does `action` from `commit` and says how it went; whether it went. Conflicts open in Review. */
export async function act(
  t: TFunction,
  target: GitTarget,
  commit: GraphCommit,
  action: GraphAction
): Promise<boolean> {
  try {
    const outcome = await api.graphAct(target, commit.id, action)
    if (outcome === 'done') {
      toast.success(done(t, commit, action))
    } else if (outcome === 'empty') {
      toast.info(t(action.kind === 'revert' ? 'graph.nothingToRevert' : 'graph.nothingToPick'))
    } else {
      toast.warning(t('graph.conflicts'))
      await useApp.getState().openReview(target)
    }
    return true
  } catch (e) {
    toastError(e as ApiError)
    return false
  } finally {
    void useApp.getState().refreshGit(target)
  }
}
