/**
 * The Plugins page's one main button, "Add": a connector (the CLI's own `mcp add` in the built-in
 * terminal, so keys and secrets are typed into the CLI, never into Nexum), or from a source.
 */
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import type { Account } from '../../lib/api'
import { TerminalQueueDialog } from './TerminalQueueDialog'

/** The button, its menu and the terminal; `onDone` runs when the terminal closes. */
export function AddMenu({
  account,
  onSource,
  onDone
}: {
  account: Account
  onSource: () => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="sm">
            {t('market.catalog.add')}
            <ChevronDownIcon className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen(true)}>
            {t('market.addConnector')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSource}>{t('market.addFromSource')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open && (
        <TerminalQueueDialog
          accounts={[account]}
          action={{ kind: 'addConnector' }}
          hint={t('market.connectorHint')}
          onDone={() => {
            setOpen(false)
            onDone()
          }}
        />
      )}
    </>
  )
}
