/** "Move to project" in a chat's menu. The agent reads the chat's text again there; no file moves. */
import { FolderInputIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import type { Session } from '../../lib/api'
import { hostOfTarget, useApp } from '../../stores/app'

/** The projects a chat can go to; greyed while it works, has a copy of its own or is elsewhere. */
export function MoveToProject({ session }: { session: Session }) {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const away = useApp((s) => !!hostOfTarget(s, { sessionId: session.id }))
  const others = projects.filter((p) => p.path && p.id !== session.projectId)
  const fixed =
    session.status === 'running' ||
    !!session.worktreePath ||
    !!session.originDevice ||
    !!session.parentSessionId
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger disabled={fixed || away || others.length === 0}>
        <FolderInputIcon aria-hidden />
        {t('chatMenu.moveToProject')}
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {others.map((p) => (
          <ContextMenuItem
            key={p.id}
            onSelect={() => void useApp.getState().moveChat(session.id, p.id)}
          >
            <span className="truncate">{p.name}</span>
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
