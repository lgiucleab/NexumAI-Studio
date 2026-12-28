/**
 * Settings → Accounts and agents, for a CLI with several accounts (Phase 4 §6.2.5): whether its chats move to
 * another account when a limit is reached, and which accounts may be used for that.
 */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import type { Account, ClientKind } from '../../../lib/api'
import { usePolicy, usePolicyText } from '../../../lib/policy'
import { setChatPrefs, useChatPrefs } from '../../../lib/chat-prefs'
import { SettingRow } from '../rows'

/** `list` with `item` in it or not. */
const put = (list: string[], item: string, on: boolean) => [
  ...list.filter((x) => x !== item),
  ...(on ? [item] : [])
]

/** Whether this CLI's chats move to another account. */
export function SwitchAccounts({ client }: { client: ClientKind }) {
  const { t } = useTranslation()
  const switches = useChatPrefs((s) => s.switches)
  const off = usePolicy((p) => p.denied.includes('autoAccountSwitch'))
  const set = usePolicyText()
  return (
    <SettingRow
      id="switchAccounts"
      title={t('settings.accounts.switch')}
      description={
        <>
          {t('settings.accounts.switchDescription', { client: t(`clients.${client}`) })}
          {off && <span className="mt-1 block text-warning">{set}</span>}
        </>
      }
    >
      <Switch
        aria-label={`${t(`clients.${client}`)}: ${t('settings.accounts.switch')}`}
        disabled={off}
        checked={!off && switches.includes(client)}
        onCheckedChange={(on) => setChatPrefs({ switches: put(switches, client, on) })}
      />
    </SettingRow>
  )
}

/** Whether chats may move to this account. */
export function CanBeUsed({ account }: { account: Account }) {
  const { t } = useTranslation()
  const { notUsed, switches } = useChatPrefs()
  const off = usePolicy((p) => p.denied.includes('autoAccountSwitch'))
  return (
    <label className="flex min-h-10 items-center gap-2 pl-4 text-[13px] text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">{account.name}</span>
      {t('settings.accounts.canBeUsed')}
      <Switch
        aria-label={`${account.name}: ${t('settings.accounts.canBeUsed')}`}
        disabled={off || !switches.includes(account.client)}
        checked={!notUsed.includes(account.id)}
        onCheckedChange={(on) => setChatPrefs({ notUsed: put(notUsed, account.id, !on) })}
      />
    </label>
  )
}
