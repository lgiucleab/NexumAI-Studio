/**
 * Settings → Accounts, for a CLI with several accounts (Phase 4 §6.2.5): whether its chats move to
 * another account when a limit is reached, and which accounts may be used for that.
 */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import type { Account, ClientKind } from '../../../lib/api'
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
  const noSwitch = useChatPrefs((s) => s.noSwitch)
  return (
    <SettingRow
      id="switchAccounts"
      title={t('settings.accounts.switch')}
      description={t('settings.accounts.switchDescription', { client: t(`clients.${client}`) })}
    >
      <Switch
        aria-label={`${t(`clients.${client}`)}: ${t('settings.accounts.switch')}`}
        checked={!noSwitch.includes(client)}
        onCheckedChange={(on) => setChatPrefs({ noSwitch: put(noSwitch, client, !on) })}
      />
    </SettingRow>
  )
}

/** Whether chats may move to this account. */
export function CanBeUsed({ account }: { account: Account }) {
  const { t } = useTranslation()
  const { notUsed, noSwitch } = useChatPrefs()
  return (
    <label className="flex flex-none items-center gap-2 text-[12.5px] text-muted-foreground">
      {t('settings.accounts.canBeUsed')}
      <Switch
        aria-label={`${account.name}: ${t('settings.accounts.canBeUsed')}`}
        disabled={noSwitch.includes(account.client)}
        checked={!notUsed.includes(account.id)}
        onCheckedChange={(on) => setChatPrefs({ notUsed: put(notUsed, account.id, !on) })}
      />
    </label>
  )
}
