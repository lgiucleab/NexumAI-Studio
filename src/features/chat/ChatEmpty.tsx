/**
 * The empty chat: Orca's "Start a chat with {agent}" state for a new chat or one with no messages yet.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { MessageSquare } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/ui/empty-state'
import type { Session } from '../../lib/api'
import './chat-empty.css'

/** Orca's empty chat, naming the CLI the composer will use (Orca's "the agent" without one). */
export function ChatEmpty({ client }: { client?: Session['client'] }) {
  const { t } = useTranslation()
  const agent = client ? t(`clients.${client}`) : t('chat.empty.agent')
  return (
    <div className="chat-empty flex min-h-0 flex-1">
      <EmptyState
        icon={MessageSquare}
        title={t('chat.empty.title', { agent })}
        description={t('chat.empty.subtitle', { agent })}
      />
    </div>
  )
}
