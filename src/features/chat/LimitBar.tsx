/**
 * Above the composer of a chat stopped by a usage limit (Phase 4 §6.2.4–5): when the limit resets
 * and whether the chat goes on by itself then, or that it is moving to another account.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import type { Session } from '../../lib/api'
import { hostOfTarget, useApp } from '../../stores/app'
import { useAway } from '../../stores/hosts'
import { STALE, useLimits, whyNone } from '../../stores/limits'
import { useNow } from '../sidebar/settled'
import { sendTime } from './format'
import { switchTargets } from './switchTargets'

/** The bar; nothing while the chat waits for no limit. */
export function LimitBar({ session }: { session: Session }) {
  const { t, i18n } = useTranslation()
  const wait = useLimits((s) => s.waits[session.id])
  const switching = useLimits((s) => s.switching[session.id])
  const accounts = useApp((s) => s.accounts)
  const status = useApp((s) => s.status)
  const now = useNow()
  const account = accounts.find((a) => a.id === session.accountId)
  const why = wait && account ? whyNone(account, now) : null
  // One bar at a time: nothing goes on before its computer is back.
  const away = useAway(useApp((s) => hostOfTarget(s, { sessionId: session.id })))
  if (away || (!wait && !switching)) {
    return null
  }
  const client = t(`clients.${session.client}`)
  const shell =
    'mx-auto mb-2 flex w-[calc(100%-36px)] max-w-(--chat-content-max-width) flex-wrap items-center gap-2 rounded-lg border border-input px-3 py-1.5 text-[13px] text-muted-foreground'
  if (switching) {
    return (
      <div role="status" className={shell}>
        {t('limit.switching', { client })}
      </div>
    )
  }
  const { setAuto, goOn } = useLimits.getState()
  const time = wait.resetsAt === null ? null : sendTime(wait.resetsAt, i18n.language, now)
  // Past a day the user says when; so does a limit that gave no time.
  const can = wait.resetsAt !== null && now - wait.resetsAt < STALE
  const others = switchTargets(accounts, status, session.accountId).filter((x) => x.state === 'ok')
  return (
    <div role="status" className={shell}>
      <span className="min-w-0 flex-1 basis-60">
        {time ? t('limit.hitResets', { client, time }) : t('limit.hit', { client })}{' '}
        {can && t(wait.auto ? 'limit.willContinue' : 'limit.wontContinue')}{' '}
        {why && t(why === 'usedUp' ? 'limit.allUsedUp' : 'limit.noneSignedIn')}
      </span>
      {can && wait.auto && (
        <Button size="xs" variant="outline" onClick={() => setAuto(session.id, false)}>
          {t('limit.dontContinue', { time })}
        </Button>
      )}
      {can && !wait.auto && (
        <Button size="xs" variant="outline" onClick={() => setAuto(session.id, true)}>
          {t('limit.continueAuto')}
        </Button>
      )}
      {!(can && wait.auto) && (
        <Button size="xs" variant="outline" onClick={() => void goOn(session.id)}>
          {t('limit.continueNow')}
        </Button>
      )}
      {others.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost">
              {t('tabs.handOff')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {others.map(({ account }) => (
              <DropdownMenuItem
                key={account.id}
                onSelect={() => void useApp.getState().handOff(session.id, account.id)}
              >
                <ClientBadge client={account.client} size={14} />
                {account.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
