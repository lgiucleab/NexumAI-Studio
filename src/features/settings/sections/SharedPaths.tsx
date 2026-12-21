/** The "Shared paths" part of a project's Settings page (Phase 4 §6.1.2). */
import { Button } from '@/components/ui/button'
import { Command, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { FileIcon, FolderIcon, PlusIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TopEntry } from '../../../lib/api'

/**
 * "Shared paths" (§6.1.2): files and folders new worktrees get from the main checkout, picked
 * from the top of the repository or typed.
 */
export function SharedPaths(p: {
  paths: string[]
  entries: TopEntry[]
  onChange: (paths: string[]) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const typed = query.trim()
  const found = p.entries.filter((e) => e.name.toLowerCase().includes(typed.toLowerCase()))
  const custom = typed && !p.paths.includes(typed) && !p.entries.some((e) => e.name === typed)
  const close = (o: boolean) => {
    setOpen(o)
    setQuery('')
  }
  const add = (path: string) => {
    p.onChange([...p.paths, path])
    close(false)
  }
  return (
    <section
      role="group"
      aria-label={t('hooks.settings.shared.title')}
      className="mt-2 flex flex-col gap-2"
    >
      <div className="flex items-start gap-6">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium">{t('hooks.settings.shared.title')}</h3>
          <p className="text-settings-detail text-muted-foreground">
            {t('hooks.settings.shared.hint')}
          </p>
        </div>
        <Popover open={open} onOpenChange={close}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="secondary">
              <PlusIcon aria-hidden />
              {t('hooks.settings.shared.add')}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <Command shouldFilter={false}>
              <CommandInput
                placeholder={t('hooks.settings.shared.placeholder')}
                value={query}
                onValueChange={setQuery}
              />
              <CommandList>
                {found.map((e) => {
                  const added = p.paths.includes(e.name)
                  const Icon = e.isFolder ? FolderIcon : FileIcon
                  return (
                    <CommandItem
                      key={e.name}
                      value={e.name}
                      disabled={added}
                      onSelect={() => add(e.name)}
                    >
                      <Icon aria-hidden />
                      <span className="truncate">{e.name}</span>
                      {added && (
                        <span className="ml-auto text-xs text-muted-foreground">
                          {t('hooks.settings.shared.added')}
                        </span>
                      )}
                    </CommandItem>
                  )
                })}
                {custom && (
                  <CommandItem value={`add:${typed}`} onSelect={() => add(typed)}>
                    <PlusIcon aria-hidden />
                    <span className="truncate">
                      {t('hooks.settings.shared.addTyped', { path: typed })}
                    </span>
                  </CommandItem>
                )}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
      {p.paths.length === 0 ? (
        <p className="text-settings-detail text-muted-foreground">
          {t('hooks.settings.shared.empty')}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {p.paths.map((path) => (
            <li
              key={path}
              className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-border bg-muted/35 py-1 pr-1 pl-2 font-mono text-[12px]"
            >
              <span className="truncate" title={path}>
                {path}
              </span>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t('hooks.settings.shared.remove', { path })}
                onClick={() => p.onChange(p.paths.filter((x) => x !== path))}
              >
                <XIcon aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-settings-detail text-muted-foreground">
        {t('hooks.settings.shared.team')}
      </p>
    </section>
  )
}
