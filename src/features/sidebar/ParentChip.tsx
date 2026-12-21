/**
 * A draft's "Child of …" chip (Phase 4 §6.1.6), or "In agent-a41" for another tool's worktree
 * (§6.1.9); removing it makes a plain chat.
 */
import { useTranslation } from 'react-i18next'
import { CornerDownRightIcon, XIcon } from 'lucide-react'
import { draftParts, findSession, useApp } from '../../stores/app'

/** The chip; nothing for a plain draft. */
export function ParentChip({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const title = useApp((s) => {
    const { parent } = draftParts(s.draft, projectId)
    return parent ? findSession(s, parent.sessionId)?.title : undefined
  })
  const at = useApp((s) => draftParts(s.draft, projectId).choice?.at?.name)
  if (title === undefined && at === undefined) {
    return null
  }
  return (
    <div className="flex pb-1.5">
      <span className="flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border border-input bg-surface pl-2 text-[13px]">
        <CornerDownRightIcon aria-hidden size={12} className="flex-none text-faint" />
        <span className="truncate">
          {at === undefined
            ? t('childChats.under', { title })
            : t('otherWorktrees.in', { name: at })}
        </span>
        <button
          type="button"
          aria-label={t('childChats.detach')}
          onClick={() => useApp.getState().detachDraft()}
          className="grid size-7 flex-none place-items-center text-faint hover:text-foreground"
        >
          <XIcon aria-hidden size={12} />
        </button>
      </span>
    </div>
  )
}
