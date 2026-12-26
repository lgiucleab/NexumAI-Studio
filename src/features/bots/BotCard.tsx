/**
 * One bot (Phase 4 §6.7.8): its name, how its line to Telegram stands, its options and its switch;
 * under them the code that makes you its owner, and what its agent asks right now.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { DropdownMenuItem } from '../../components/ui/dropdown-menu'
import { Switch } from '../../components/ui/switch'
import * as api from '../../lib/api'
import { cn } from '../../lib/cn'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { PermissionCard } from '../chat/PermissionCard'
import { buildTranscript } from '../chat/transcript'
import { useReply } from '../issues/useReply'
import { OptionsMenu } from '../settings/rows'

/** How often a shown code is asked for again: it lives an hour. */
const CODE_AGAIN = 5 * 60_000

/** How each state is colored; what needs you to act is red. */
const TONE: Record<api.BotRow['state'], string> = {
  connecting: 'text-faint',
  on: 'text-green',
  offline: 'text-faint',
  elsewhere: 'text-red',
  token: 'text-red',
  paused: 'text-faint'
}

/** The bot's row and what is under it. */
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
  const open = useApp((s) => s.open)
  const [busy, setBusy] = useState(false)
  const waiting = state === 'on' && !bot.owner
  /** Switches the bot on or off; the list is read again when the backend says so. */
  const pause = async (paused: boolean) => {
    setBusy(true)
    await api.botsPause(bot.id, paused).catch((e: api.ApiError) => toastError(e))
    setBusy(false)
  }
  return (
    <section
      aria-label={setup.name}
      className="flex flex-col gap-2 border-b border-border py-3 text-[13px]"
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-[14px] font-medium">{setup.name}</h3>
          <p className="text-muted-foreground">
            <span>{t('bots.telegram')}</span>
            <span
              className={cn(
                'before:mx-1 before:text-muted-foreground before:content-["·"]',
                waiting ? 'text-faint' : TONE[state]
              )}
            >
              {t(waiting ? 'bots.unpaired' : `bots.state.${state}`)}
            </span>
          </p>
        </div>
        <OptionsMenu label={t('accounts.menu', { name: setup.name })}>
          {sessionId && (
            <DropdownMenuItem
              onSelect={() => void open({ kind: 'session', id: sessionId, view: 'chat' })}
            >
              {t('bots.openChat')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onEdit}>{t('bots.edit')}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={onRemove}>
            {t('common.remove')}
          </DropdownMenuItem>
        </OptionsMenu>
        <Switch
          aria-label={setup.name}
          checked={state !== 'paused'}
          disabled={busy}
          onCheckedChange={(on) => void pause(!on)}
        />
      </div>
      {waiting && <Pair bot={bot} />}
      {!client && <p className="text-red">{t('bots.noAccount')}</p>}
      {sessionId && client && <NeedsYou chat={sessionId} client={client} />}
    </section>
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
  const answerPlan = useApp((s) => s.answerPlan)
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
              onPlan={(id, a) => void answerPlan(chat, id, a)}
            />
          )
      )}
    </div>
  )
}
