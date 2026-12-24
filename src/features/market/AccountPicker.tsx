/**
 * The Plugins and Skills pages' one account menu: every provider with its accounts, "All … accounts"
 * (each change then goes to all of that provider's), and for a provider with none, a way to add one.
 */
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ClientBadge } from '../../components/ClientBadge'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import type { ClientKind } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useMarket } from '../../stores/market'
import { DOT } from '../chat/format'

/** The providers with plugins, in the menu's order. */
const PROVIDERS: ClientKind[] = ['claude', 'codex', 'gemini', 'open_code']

/** The menu; picking an account also picks its provider. */
export function AccountPicker() {
  const { t } = useTranslation()
  const accounts = useApp((s) => s.accounts)
  const { client, accountByClient, allAccounts, setClient, setAccount, setAllAccounts } =
    useMarket()
  const own = accounts.filter((a) => a.client === client)
  const chosen = own.find((a) => a.id === accountByClient[client])
  const all = own.length > 1 && allAccounts
  const name = t(`clients.${client}`)
  const allName = t('market.allAccounts', { client: name, count: own.length })
  const label = all ? allName : [name, chosen?.name].filter(Boolean).join(DOT)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          aria-label={[t('market.pickAccount'), label].join(DOT)}
          variant="outline"
          size="sm"
        >
          <ClientBadge client={client} size={16} />
          <span className="max-w-56 truncate">{label}</span>
          <ChevronDownIcon className="size-3.5 text-faint" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {PROVIDERS.map((c) => {
          const list = accounts.filter((a) => a.client === c)
          return (
            <div key={c}>
              <DropdownMenuLabel>{t(`clients.${c}`)}</DropdownMenuLabel>
              {list.map((a) => (
                <DropdownMenuCheckboxItem
                  key={a.id}
                  role="menuitem"
                  checked={!all && a.id === chosen?.id}
                  onCheckedChange={() => {
                    setClient(c)
                    setAccount(a.id)
                    setAllAccounts(false)
                  }}
                >
                  <span className="truncate">{a.name}</span>
                </DropdownMenuCheckboxItem>
              ))}
              {c === client && list.length > 1 && (
                <DropdownMenuCheckboxItem checked={all} onCheckedChange={setAllAccounts}>
                  {allName}
                </DropdownMenuCheckboxItem>
              )}
              {list.length === 0 && (
                <DropdownMenuItem
                  className="text-muted-foreground"
                  // Shows that provider's empty page, which has the button to add one.
                  onSelect={() => setClient(c)}
                >
                  {t('market.addAccount', { client: t(`clients.${c}`) })}
                </DropdownMenuItem>
              )}
            </div>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
