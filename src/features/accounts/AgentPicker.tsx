/** Which agent a new account is for: the four best known as cards, the others in a list to search. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import { Input } from '../../components/ui/input'
import type { ClientKind } from '../../lib/api'
import { cn } from '../../lib/cn'
import { CLIENT_ORDER } from '../chat/switchTargets'
import { Card } from '../onboarding/Cards'
import { MoreOptions } from '../settings/rows'

/** The agents with a card, which says which plan or account they use. */
const MAIN = ['claude', 'codex', 'gemini', 'open_code'] as const
/** All the others. */
const OTHERS = CLIENT_ORDER.filter((c) => !(MAIN as readonly ClientKind[]).includes(c))

/** The picker. */
export function AgentPicker(p: { value: ClientKind; onChange: (client: ClientKind) => void }) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  // One of the others chosen before the dialog opened is in sight.
  const [open] = useState(() => OTHERS.includes(p.value))
  const found = OTHERS.filter((c) =>
    t(`clients.${c}`).toLowerCase().includes(query.trim().toLowerCase())
  )
  return (
    <div role="radiogroup" aria-label={t('accounts.provider')}>
      <div className="grid grid-cols-2 gap-2">
        {MAIN.map((c) => (
          <Card
            key={c}
            icon={<ClientBadge client={c} size={18} />}
            title={t(`clients.${c}`)}
            hint={t(`accounts.plans.${c}`)}
            picked={c === p.value}
            onClick={() => p.onChange(c)}
          />
        ))}
      </div>
      <MoreOptions title={t('accounts.moreAgents', { n: OTHERS.length })} open={open}>
        <div className="pb-2">
          <Input
            type="search"
            value={query}
            aria-label={t('settings.agents.search')}
            placeholder={t('settings.agents.search')}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="mt-2 grid max-h-44 grid-cols-2 gap-1 overflow-y-auto p-1">
            {found.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === p.value}
                onClick={() => p.onChange(c)}
                className={cn(
                  'flex min-h-8 min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                  c === p.value && 'bg-accent ring-1 ring-theme-accent'
                )}
              >
                <ClientBadge client={c} size={16} />
                <span className="truncate">{t(`clients.${c}`)}</span>
              </button>
            ))}
          </div>
          {found.length === 0 && (
            <p className="text-[13px] text-muted-foreground">{t('settings.agents.none')}</p>
          )}
        </div>
      </MoreOptions>
    </div>
  )
}
