/**
 * A tab group with nothing open (after a split, or once its last tab
 * closed): Orca's landing, "Search agents and files". `/` focuses the search
 * while the group has the focus; it offers the project's chats, a terminal, a
 * browser and, once typed into, the project's files. "Close pane" closes the
 * group when there are others.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '../../components/ui/command'
import { gitFiles } from '../../lib/api'
import { useApp } from '../../stores/app'

/** How many files the search shows. */
const FILES_SHOWN = 20
const NONE: never[] = []

/** Props: the group's id, whether there are other groups, and whether it has the focus. */
type Props = { id: string; several: boolean; focused: boolean }

/** The landing. */
export function EmptyGroup({ id, several, focused }: Props) {
  const { t } = useTranslation()
  const projectId = useApp((s) => s.activeProject)
  const chats = useApp(
    useShallow((s) =>
      (s.sessions[projectId ?? ''] ?? NONE).filter((x) => !x.archivedAt && !x.parentSessionId)
    )
  )
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [files, setFiles] = useState<string[]>([])

  // `/` from anywhere outside a text field, while this group has the focus.
  useEffect(() => {
    if (!focused) {
      return
    }
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null
      const typing = el?.closest('input, textarea, [contenteditable="true"], .xterm')
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [focused])

  // The file list is read once something is typed (a big repository is slow to list).
  const searching = query.trim() !== ''
  useEffect(() => {
    if (!searching || !projectId) {
      return
    }
    let live = true
    gitFiles({ projectId })
      .then((list) => live && setFiles(list ?? []))
      .catch(() => live && setFiles([]))
    return () => {
      live = false
    }
  }, [searching, projectId])

  const app = useApp.getState
  const q = query.trim().toLowerCase()
  const shownFiles = searching
    ? files.filter((f) => f.toLowerCase().includes(q)).slice(0, FILES_SHOWN)
    : []

  return (
    <div className="flex flex-1 flex-col items-center overflow-y-auto px-6 pt-[12vh]">
      <Command className="w-full max-w-[360px] bg-transparent" shouldFilter>
        <CommandInput
          ref={input}
          value={query}
          onValueChange={setQuery}
          placeholder={t('tabs.search')}
        />
        <CommandList className="max-h-none">
          <CommandEmpty>{t('tabs.noMatch')}</CommandEmpty>
          {chats.length > 0 && (
            <CommandGroup heading={t('tabs.chats')}>
              {chats.map((c) => (
                <CommandItem
                  key={c.id}
                  value={`chat ${c.id} ${c.title}`}
                  onSelect={() => void app().open({ kind: 'session', id: c.id, view: 'chat' })}
                >
                  {c.title}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          <CommandGroup heading={t('tabs.open')}>
            <CommandItem
              value={`terminal ${t('panes.terminal')}`}
              onSelect={() => app().openPanelItem('terminal')}
            >
              {t('panes.terminal')}
            </CommandItem>
            <CommandItem
              value={`browser ${t('changes.browser')}`}
              onSelect={() => app().openBrowser()}
            >
              {t('changes.browser')}
            </CommandItem>
          </CommandGroup>
          {shownFiles.length > 0 && projectId && (
            <CommandGroup heading={t('tabs.files')}>
              {shownFiles.map((f) => (
                <CommandItem
                  key={f}
                  value={`file ${f}`}
                  onSelect={() => app().openPreview({ projectId }, f)}
                  className="font-mono text-[12.5px]"
                >
                  {f}
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
      {several && (
        <button
          type="button"
          onClick={() => app().closeGroup(id)}
          className="mt-4 text-[13px] text-faint hover:text-foreground"
        >
          {t('tabs.closePane')}
        </button>
      )}
    </div>
  )
}
