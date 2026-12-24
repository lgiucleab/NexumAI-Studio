/**
 * One bot (Phase 4 §6.7.8): who it is, how its line to Telegram stands, the code that makes you
 * its owner, and what its agent asks right now.
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import * as api from '../../lib/api'
import { useApp } from '../../stores/app'
import { DOT } from '../chat/format'
import { PermissionCard } from '../chat/PermissionCard'
import { buildTranscript } from '../chat/transcript'
import { useReply } from '../issues/useReply'

/** How often a shown code is asked for again: it lives an hour. */
const CODE_AGAIN = 5 * 60_000

/** How each state is colored; what needs you to act is red. */
const TONE: Record<api.BotRow['state'], string> = {
  connecting: 'text-faint',
  on: 'text-green',
  offline: 'text-faint',
  elsewhere: 'text-red',
  token: 'text-red'
}

/** The card and its buttons. */
export function BotCard({
  row: { bot, state },
  onEdit,
  onRemove
}: {
  row: api.BotRow
  onEdit: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const { setup, sessionId } = bot
  const client = useApp((s) => s.accounts.find((a) => a.id === setup.accountId)?.client)
  const project = useApp((s) => s.projects.find((p) => p.id === setup.projectId)?.name)
  const open = useApp((s) => s.open)
  const about = [t('bots.tag'), client && t(`clients.${client}`), t('bots.here')]
  const waiting = state === 'on' && !bot.owner
  return (
    <section aria-label={setup.name} className="rounded-xl border border-border bg-surface">
      <header className="flex items-center gap-2.5 border-b border-border px-4 py-2.5">
        <h3 className="truncate text-[14px] font-semibold">{setup.name}</h3>
        <Badge variant="compactMuted">{about.filter(Boolean).join(DOT)}</Badge>
        <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{project}</span>
        {sessionId && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => void open({ kind: 'session', id: sessionId, view: 'chat' })}
          >
            {t('bots.openChat')}
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={onEdit}>
          {t('bots.edit')}
        </Button>
        <Button size="xs" variant="ghost" onClick={onRemove}>
          {t('common.remove')}
        </Button>
      </header>
      <div className="flex flex-col gap-2 px-4 py-3 text-[13px]">
        <Line name={t('bots.telegram')}>
          <span className={waiting ? 'text-faint' : TONE[state]}>
            {t(waiting ? 'bots.unpaired' : `bots.state.${state}`)}
          </span>
        </Line>
        {waiting && <Pair bot={bot} />}
        {!client && <p className="text-red">{t('bots.noAccount')}</p>}
        <Line name={t('bots.slack')}>
          <span className="text-faint">{t('bots.later')}</span>
        </Line>
        <Line name={t('bots.mentions')}>
          <span className="text-faint">{t('bots.later')}</span>
        </Line>
        {sessionId && client && <NeedsYou chat={sessionId} client={client} />}
      </div>
    </section>
  )
}

/** One place a bot can be asked from. */
function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>{name}</span>
      {children}
    </div>
  )
}

/** The code its owner-to-be sends, and a link that opens Telegram with it. */
function Pair({ bot }: { bot: api.BotRow['bot'] }) {
  const { t } = useTranslation()
  const { data, reload } = useReply(bot.id, () => api.botsCode(bot.id))
  useEffect(() => {
    const again = setInterval(reload, CODE_AGAIN)
    return () => clearInterval(again)
  }, [reload])
  if (!data) {
    return null
  }
  return (
    <div className="rounded-lg border border-border px-3 py-2.5">
      <p className="text-muted-foreground">{t('bots.pair', { name: bot.username })}</p>
      <div className="mt-2 flex items-center gap-3">
        <code className="font-mono text-[14px] select-text">{data.text}</code>
        <Button variant="outline" size="xs" onClick={() => void api.openLink(data.link)}>
          {t('bots.openTelegram')}
        </Button>
      </div>
    </div>
  )
}

/** What the bot's agent asks, answered here as well as in Telegram. */
function NeedsYou({ chat, client }: { chat: string; client: api.ClientKind }) {
  const { t } = useTranslation()
  const events = useApp((s) => s.events[chat])
  const answer = useApp((s) => s.answer)
  const asked = buildTranscript(events ?? []).filter(
    (i) => i.kind === 'permission' && i.state === 'open'
  )
  if (asked.length === 0) {
    return null
  }
  return (
    <div className="mt-1 flex flex-col gap-2">
      <h4 className="font-semibold text-attention-text">{t('bots.needsYou')}</h4>
      {asked.map(
        (item) =>
          item.kind === 'permission' && (
            <PermissionCard
              key={item.id}
              item={item}
              client={client}
              onAnswer={(id, decision, answers) => void answer(chat, id, decision, answers)}
            />
          )
      )}
    </div>
  )
}
