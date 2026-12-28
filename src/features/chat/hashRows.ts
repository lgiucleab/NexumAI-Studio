/** What the composer's `#` offers: the project's other chats, then its open pull requests. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Session } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { useApp } from '../../stores/app'
import { usePrs } from '../scm/prs'
import type { HashRow } from './mentions'

const NONE: Session[] = []

/** The rows for a chat (`sessionId`, if it is one already) of a project. */
export function useHashRows(projectId: string | null, sessionId?: string): HashRow[] {
  const { t } = useTranslation()
  const chats = useApp((s) => s.sessions[projectId ?? ''] ?? NONE)
  const prs = usePrs((s) => s.byProject[projectId ?? ''])
  return useMemo(() => {
    const at = (s: Session) => s.lastActivityAt ?? s.createdAt
    const titles = new Set<string>()
    // shortcut: of chats with the same title only the last used is offered, name them apart to pick.
    const rows: HashRow[] = [...chats]
      .sort((a, b) => at(b) - at(a))
      .filter((s) => s.id !== sessionId && !s.parentSessionId && s.archivedAt === null)
      .filter((s) => !titles.has(s.title) && titles.add(s.title))
      .map((s) => ({
        label: s.title,
        insert: `#${s.title}`,
        detail: timeAgo(at(s), undefined, 'long'),
        chat: s.id
      }))
    return rows.concat(
      Object.values(prs ?? {})
        .sort((a, b) => b.number - a.number)
        .map((x) => ({
          label: `#${x.number} ${x.title}`,
          insert: x.url,
          detail: t('chat.mention.prOpen')
        }))
    )
  }, [chats, prs, sessionId, t])
}
