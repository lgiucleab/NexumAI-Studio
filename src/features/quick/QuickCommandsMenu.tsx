/**
 * The ▶ button at the right of the tab bar (spec 6.3.4): a searchable list of the project's quick
 * commands and every project's. Picking one runs it in its own tab, or sends it to its agent in a
 * new chat; each row can be copied, edited or deleted.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { CopyIcon, PencilIcon, PlayIcon, PlusIcon, XIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '../../components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import type { SavedCommand } from '../../lib/api'
import { copyText } from '../../lib/toast'
import { commandName, useApp } from '../../stores/app'
import { openQuickDialog, useQuickCommands } from './dialog'

/** The button and its popover. */
export function QuickCommandsMenu() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { project, own, everywhere } = useQuickCommands()
  const words = query.trim().toLowerCase()
  const found = (list: SavedCommand[]) =>
    list.filter((c) => [c.label, c.command].join('\n').toLowerCase().includes(words))
  const groups = [
    { title: project, list: found(own) },
    { title: t('quick.allProjects'), list: found(everywhere) }
  ].filter((g) => g.list.length > 0)
  const show = (o: boolean) => {
    setOpen(o)
    setQuery('')
  }
  const edit = (c: SavedCommand | null) => {
    show(false)
    openQuickDialog(c)
  }
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger
        aria-label={t('quick.title')}
        title={t('quick.title')}
        className="grid h-6 w-6 flex-none place-items-center rounded-md text-faint hover:bg-default/60 hover:text-foreground data-[state=open]:bg-default data-[state=open]:text-foreground"
      >
        <PlayIcon aria-hidden width={13} height={13} />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder={t('quick.search')} value={query} onValueChange={setQuery} />
          <CommandList>
            {groups.length === 0 && (
              <p className="px-3 py-4 text-center text-[12.5px] text-muted-foreground">
                {t(words ? 'quick.noneFound' : 'quick.empty')}
              </p>
            )}
            {groups.map((g) => (
              <CommandGroup key={g.title} heading={g.title}>
                {g.list.map((c) => (
                  <Row
                    key={c.id}
                    command={c}
                    onRun={() => {
                      show(false)
                      void useApp.getState().runCommand(c.id)
                    }}
                    onEdit={() => edit(c)}
                  />
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
        <button
          type="button"
          onClick={() => edit(null)}
          className="flex w-full items-center gap-2 border-t border-border px-3 py-2 text-left text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <PlusIcon aria-hidden size={14} />
          {t('quick.add')}
        </button>
      </PopoverContent>
    </Popover>
  )
}

/** One command: its icon, name and text, with Copy, Edit and Delete while pointed at. */
function Row(p: { command: SavedCommand; onRun: () => void; onEdit: () => void }) {
  const { t } = useTranslation()
  const c = p.command
  return (
    <CommandItem value={c.id} data-command={c.id} onSelect={p.onRun} className="group gap-2.5">
      <QuickIcon command={c} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px]">{commandName(c)}</span>
        <span className="block truncate font-mono text-[11.5px] text-muted-foreground">
          {c.agent ? [t(`clients.${c.agent}`), c.command].join(': ') : c.command}
        </span>
      </span>
      <span className="flex flex-none gap-0.5 opacity-0 group-hover:opacity-100 group-data-[selected=true]:opacity-100 focus-within:opacity-100">
        <RowButton label={t('quick.copy')} onClick={() => void copyText(c.command)}>
          <CopyIcon size={13} />
        </RowButton>
        <RowButton label={t('quick.edit')} onClick={p.onEdit}>
          <PencilIcon size={13} />
        </RowButton>
        <RowButton
          label={t('quick.remove')}
          onClick={() => void useApp.getState().removeCommand(c.id)}
        >
          <XIcon size={13} />
        </RowButton>
      </span>
    </CommandItem>
  )
}

/** A row's small button; pressing it does not run the row. */
function RowButton(p: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={p.label}
      title={p.label}
      onClick={(e) => {
        e.stopPropagation()
        p.onClick()
      }}
      // Enter on the button is its own, not the list's.
      onKeyDown={(e) => e.stopPropagation()}
      className="rounded p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
    >
      {p.children}
    </button>
  )
}

/** ▶ for a command line, the agent's logo for a prompt. */
export function QuickIcon({ command }: { command: SavedCommand }) {
  return command.agent ? (
    <ClientBadge client={command.agent} size={14} />
  ) : (
    <PlayIcon aria-hidden className="size-3.5 flex-none text-muted-foreground" />
  )
}
