/** What Activity's rows do: open a chat, mark read or unread, clear (with Undo), copy. */
import { toast } from 'sonner'
import i18n from '../../i18n'
import { copyText } from '../../lib/toast'
import { folderOf, useApp } from '../../stores/app'
import { ownPath } from '../../lib/place'
import type { Thread } from './threads'

/** Opens the thread's chat (opening a chat marks it read). */
export function openThread(t: Thread): void {
  void useApp.getState().open({ kind: 'session', id: t.id, view: 'chat' })
}

/** Marks threads read or unread; to-dos are skipped, as in Orca. */
export function markThreads(threads: Thread[], unread: boolean): void {
  for (const t of threads) {
    if (!t.todo && t.unread !== unread) {
      void useApp.getState().updateSession(t.id, { unread })
    }
  }
}

/** Clears finished threads from the lists; returns the cutoffs they had, for Undo. */
export function clearThreads(threads: Thread[]): Map<string, number | null> {
  const before = new Map<string, number | null>()
  for (const t of threads.filter((x) => x.clearable)) {
    before.set(t.id, t.session.activityClearedAt)
    const cutoff = Math.max(t.session.activityClearedAt ?? 0, t.at, Date.now())
    void useApp.getState().updateSession(t.id, { activityClearedAt: cutoff, unread: false })
  }
  return before
}

/** "Clear completed": clears every finished thread and offers Undo in a toast. */
export function clearCompleted(threads: Thread[]): void {
  const before = clearThreads(threads)
  if (before.size === 0) {
    return
  }
  toast(i18n.t('activity.cleared', { count: before.size }), {
    action: {
      label: i18n.t('activity.undo'),
      onClick: () => {
        for (const [id, cutoff] of before) {
          void useApp.getState().updateSession(id, { activityClearedAt: cutoff })
        }
      }
    }
  })
}

/** Copies the chat's folder (its worktree, else its project's path). */
export function copyPath(t: Thread): void {
  const path = folderOf(useApp.getState(), { sessionId: t.session.id }) ?? t.session.worktreePath
  if (path) {
    void copyText(ownPath(path))
  }
}

/** Copies the chat's title. */
export function copyTitle(t: Thread): void {
  void copyText(t.session.title)
}
