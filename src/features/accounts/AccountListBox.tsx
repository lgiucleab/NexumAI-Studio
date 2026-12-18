/**
 * The accounts as an accessible list box (listbox, group and option roles; arrow keys move
 * between rows), grouped by provider (Claude Code, Codex, Gemini, OpenCode): each row shows the account's mark, its name and either its 5-hour use, "This
 * chat", or why it can't be picked. Used by the chat header's account chip and the
 * composer's "More models". Picking is always the user's click: nothing switches by itself.
 */
import { CheckIcon } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { cn } from '../../lib/cn'
import { CLIENT_ORDER, type SwitchTarget } from '../chat/switchTargets'
import { accountMark } from './mark'

/** Props: the rows, and what a pick does (none: the list only shows). */
type Props = {
  targets: SwitchTarget[]
  onSelect?: (accountId: string) => void
  className?: string
}

/** Arrow keys, Home and End move focus between the rows that can be picked (the listbox pattern). */
function moveFocus(e: KeyboardEvent<HTMLDivElement>) {
  const rows = [
    ...e.currentTarget.querySelectorAll<HTMLElement>('[role=option]:not([aria-disabled=true])')
  ]
  const i = rows.indexOf(document.activeElement as HTMLElement)
  const next =
    e.key === 'ArrowDown'
      ? rows[Math.min(i + 1, rows.length - 1)]
      : e.key === 'ArrowUp'
        ? rows[Math.max(i - 1, 0)]
        : e.key === 'Home'
          ? rows[0]
          : e.key === 'End'
            ? rows.at(-1)
            : undefined
  if (next) {
    e.preventDefault()
    next.focus()
  }
}

/** The grouped list; the current account is marked selected. */
export function AccountListBox({ targets, onSelect, className }: Props) {
  const { t } = useTranslation()
  const current = targets.find((x) => x.state === 'current')?.account.id
  // Only rows that can take the chat are pickable; the current one stays readable.
  const pickable = (x: SwitchTarget) => x.account.id === current || (x.state === 'ok' && !!onSelect)
  // One Tab stop: the current row, else the first pickable one.
  const tabStop = current ?? targets.find(pickable)?.account.id
  const pick = (id: string) => {
    if (id !== current) {
      onSelect?.(id)
    }
  }
  return (
    <div
      role="listbox"
      aria-label={t('chat.switchTitle')}
      onKeyDown={moveFocus}
      className={cn('flex w-full flex-col gap-1', className)}
    >
      {CLIENT_ORDER.map((client) => {
        const list = targets.filter((x) => x.account.client === client)
        if (list.length === 0) {
          return null
        }
        return (
          <div key={client} role="group" aria-label={t(`clients.${client}`)}>
            <div
              aria-hidden
              className="flex items-center gap-2 px-2 pt-1 pb-0.5 text-xs text-muted-foreground"
            >
              <ClientBadge client={client} size={13} />
              {t(`clients.${client}`)}
            </div>
            {list.map((x) => {
              const { account, state, pct } = x
              const enabled = pickable(x)
              return (
                <div
                  key={account.id}
                  role="option"
                  aria-selected={account.id === current}
                  aria-disabled={!enabled || undefined}
                  tabIndex={account.id === tabStop ? 0 : -1}
                  aria-label={t('chat.switchRow', {
                    provider: t(`clients.${client}`),
                    name: account.name
                  })}
                  onClick={() => enabled && pick(account.id)}
                  onKeyDown={(e) => {
                    if (enabled && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      pick(account.id)
                    }
                  }}
                  className={cn(
                    'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none select-none',
                    'hover:bg-accent focus-visible:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    'aria-disabled:opacity-50 aria-disabled:hover:bg-transparent'
                  )}
                >
                  <span
                    className="grid size-6 flex-none place-items-center rounded-md bg-secondary font-mono text-[12px] font-semibold"
                    style={{ color: account.color }}
                  >
                    {accountMark(account)}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{account.name}</span>
                    <span
                      className={cn(
                        'text-xs text-muted-foreground',
                        state === 'ok' && pct != null && pct >= 90 && 'text-warn-text'
                      )}
                    >
                      {state === 'current'
                        ? t('chat.thisChat')
                        : state === 'soon'
                          ? t('chat.chatSoon')
                          : state === 'signedOut'
                            ? t('accounts.signedOut')
                            : pct != null
                              ? t('chat.switchUsed', { pct: Math.round(pct) })
                              : t('accounts.signedIn')}
                    </span>
                  </div>
                  {account.id === current && <CheckIcon aria-hidden className="size-4 flex-none" />}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
