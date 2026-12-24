/**
 * "Add connector": opens the CLI's own `mcp add` in the built-in terminal for
 * one account, so keys and secrets are typed into the CLI, never into Nexum.
 */
import { Button } from '@/components/ui/button'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PlusIcon } from '../../components/icons'
import type { Account } from '../../lib/api'
import { TerminalQueueDialog } from './TerminalQueueDialog'

/** The button and its terminal; `onDone` runs when the terminal closes. */
export function ConnectorActions({ account, onDone }: { account: Account; onDone: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type="button"
        onClick={() => setOpen(true)}
        variant="outline"
        size="toolbar"
        className="flex-none"
      >
        <PlusIcon width={12} height={12} />
        {t('market.addConnector')}
      </Button>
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
