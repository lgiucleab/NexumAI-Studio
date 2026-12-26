/**
 * Worktree cleanup (Phase 4 §6.1.7): the open "Clean up worktrees" dialog, the branches kept
 * for review after a removal, and removing the worktrees the user picked.
 */
import { toast } from 'sonner'
import { create } from 'zustand'
import i18n from '../i18n'
import type { KeptBranch, Worktree } from '../lib/api'
import { useApp } from './app'

/** The dialogs' state and what opens them. */
type Cleanup = {
  /** The dialog's project (null = all); undefined while closed. */
  scope: string | null | undefined
  /** Kept branches being reviewed; null while that dialog is closed. */
  kept: KeptBranch[] | null
  open(projectId: string | null): void
  close(): void
  review(kept: KeptBranch[] | null): void
  /** Removes worktrees one after the other, then says how many went and what was kept. */
  remove(list: Worktree[]): Promise<void>
}

export const useCleanup = create<Cleanup>()((set) => ({
  scope: undefined,
  kept: null,
  open: (scope) => set({ scope }),
  close: () => set({ scope: undefined }),
  review: (kept) => set({ kept }),
  async remove(list) {
    let removed = 0
    const kept: KeptBranch[] = []
    for (const w of list) {
      // The user agreed to lose the changes shown; new ones are refused by the backend.
      const left = await useApp.getState().cleanWorktree(w.sessionId, w.changes > 0)
      if (left) {
        removed += 1
        kept.push(...left)
      }
    }
    announceRemoved(removed, kept)
  }
}))

/** "Worktrees removed: 3", with "Review" when unmerged branches were kept. */
export function announceRemoved(removed: number, kept: KeptBranch[]) {
  if (removed === 0) {
    return
  }
  toast.success(
    i18n.t('cleanup.removed', { n: removed }),
    kept.length === 0
      ? undefined
      : {
          description: i18n.t('cleanup.kept.toReview', { n: kept.length }),
          duration: Infinity,
          closeButton: true,
          action: {
            label: i18n.t('cleanup.kept.review'),
            onClick: () => useCleanup.getState().review(kept)
          }
        }
  )
}
