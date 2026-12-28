/** The account and mode menus of New team, one of each for every agent it starts. */
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslation } from 'react-i18next'
import type { Account, ClientKind } from '../../lib/api'
import { limitMode, modeAllowed } from '../../lib/policy'
import { modeKey, modes } from '../chat/modes'

/** Select item value standing for "default mode" (Radix Select forbids empty values). */
const DEFAULT_MODE = '__default'

/** Picks the account an agent works with. */
export function AccountSelect(p: {
  label: string
  accounts: Account[]
  value: string
  onChange: (id: string) => void
}) {
  const { t } = useTranslation()
  return (
    <Select value={p.value} onValueChange={p.onChange}>
      <SelectTrigger size="sm" className="w-full" aria-label={p.label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {p.accounts.map((a) => (
          <SelectItem key={a.id} value={a.id}>
            {t('teams.new.accountOption', { client: t(`clients.${a.client}`), name: a.name })}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Picks the mode an agent starts in; null is its CLI's default. */
export function ModeSelect(p: {
  label: string
  client: ClientKind
  value: string | null
  onChange: (mode: string | null) => void
}) {
  const { t } = useTranslation()
  return (
    <Select
      value={limitMode(p.client, p.value) ?? DEFAULT_MODE}
      onValueChange={(v) => p.onChange(v === DEFAULT_MODE ? null : v)}
    >
      <SelectTrigger size="sm" className="w-full" aria-label={p.label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {modes(p.client)
          .filter((m) => modeAllowed(p.client, m))
          .map((m) => (
            <SelectItem key={m ?? DEFAULT_MODE} value={m ?? DEFAULT_MODE}>
              {t(modeKey(m, p.client))}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  )
}
