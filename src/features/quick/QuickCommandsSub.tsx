/**
 * "Quick commands" in a terminal's right-click menu: a command line is typed into that terminal;
 * a prompt opens its chat.
 */
import { useTranslation } from 'react-i18next'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import type { SavedCommand } from '../../lib/api'
import { commandName } from '../../stores/app'
import { openQuickDialog, runInTerminal, useQuickCommands } from './dialog'
import { QuickIcon } from './QuickCommandsMenu'

/** The submenu for terminal `termKey`. */
export function QuickCommandsSub({ termKey }: { termKey: string }) {
  const { t } = useTranslation()
  const { own, everywhere } = useQuickCommands()
  const rows = (list: SavedCommand[]) =>
    list.map((c) => (
      <ContextMenuItem key={c.id} onSelect={() => runInTerminal(termKey, c)}>
        <QuickIcon command={c} />
        <span className="truncate">{commandName(c)}</span>
      </ContextMenuItem>
    ))
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>{t('quick.title')}</ContextMenuSubTrigger>
      <ContextMenuSubContent className="max-w-72">
        {rows(own)}
        {own.length > 0 && everywhere.length > 0 && <ContextMenuSeparator />}
        {rows(everywhere)}
        {own.length + everywhere.length > 0 && <ContextMenuSeparator />}
        <ContextMenuItem onSelect={() => openQuickDialog()}>{t('quick.add')}</ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
  )
}
