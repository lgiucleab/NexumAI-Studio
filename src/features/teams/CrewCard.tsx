/**
 * The workers of a chat, above its message box (Phase 4 §6.7.4): what each does, and what it
 * asks. A row opens the worker's own chat, where its permission questions are answered. The rows
 * are also in the chat's details card.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import type { Session } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useCrews } from '../../stores/crews'

/** How each state is colored: what waits for someone stands out. */
const COLORS = {
  working: 'text-green',
  asks: 'text-attention-text',
  done: 'text-muted-foreground',
  failed: 'text-red'
}

/** The workers, one per row; nothing for a chat without any. */
export function CrewRows({ session, className }: { session: Session; className?: string }) {
  const { t } = useTranslation()
  const workers = useCrews((s) => s.of[session.id])
  const load = useCrews((s) => s.load)
  useEffect(() => void load(session.id), [load, session.id])
  const chats = useApp((s) => s.sessions[session.projectId])
  const open = useApp((s) => s.open)
  if (!workers?.length) {
    return null
  }
  return (
    <section aria-label={t('teams.crew.workers')} className={className}>
      <h3 className="pb-1 text-[13px] text-muted-foreground">
        {t('teams.crew.count', { n: workers.length })}
      </h3>
      <ul>
        {workers.map((w) => {
          const chat = chats?.find((s) => s.id === w.sessionId)
          return (
            <li key={w.sessionId}>
              <button
                type="button"
                onClick={() => void open({ kind: 'session', id: w.sessionId, view: 'chat' })}
                className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left hover:bg-default"
              >
                {chat && <ClientBadge client={chat.client} size={16} />}
                <span className="min-w-0 flex-1 truncate text-foreground">{chat?.title}</span>
                <span className={cn('max-w-[60%] truncate text-[13px]', COLORS[w.state])}>
                  {w.question
                    ? t('teams.crew.asks', { question: w.question })
                    : t(`teams.crew.state.${w.state}`)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The card above the message box; `className` hides it where the details card has the rows. */
export function CrewCard({ session, className }: { session: Session; className?: string }) {
  return (
    <CrewRows
      session={session}
      className={cn(
        'mx-[18px] mb-2.5 max-h-48 overflow-y-auto rounded-[10px] border border-border bg-panel-field px-3 py-2',
        className
      )}
    />
  )
}
