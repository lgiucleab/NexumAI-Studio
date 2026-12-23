/**
 * Quick Open (Phase 4 §6.5.4, ⌘P / Ctrl+P): finds a file of the focused chat's or project's folder
 * by any part of its path, and opens it, at a line when ":42" is added, here or to the side.
 */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { CommandDialog, CommandInput, CommandItem, CommandList } from '../../components/ui/command'
import * as api from '../../lib/api'
import type { GitTarget } from '../../lib/api'
import { pressed } from '../../lib/keyboard/shortcuts'
import { modHeld, modLabel } from '../../lib/platform'
import { panelTarget, targetKey, useApp } from '../../stores/app'
import { QUICK_OPEN_EVENT } from '../appmenu/actions'
import { Marked } from '../jump/JumpRows'
import { Hint } from '../jump/JumpPalette'
import { openAt } from '../files/open'
import { find, parse, type Found } from './rank'
import { recentFiles, trackFiles } from './recents'

/** The open dialog, for one folder. */
function Open({ target, close }: { target: GitTarget; close: () => void }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useState('')
  const [files, setFiles] = useState<string[] | null | undefined>(undefined)
  const [ignored, setIgnored] = useState<string[]>([])
  const [recents] = useState(() => recentFiles(targetKey(target)))
  const [moved, setMoved] = useState('')
  useEffect(() => {
    api.gitFiles(target).then(setFiles, () => setFiles(null))
    // They are only extra: without them the rest still opens.
    api.gitFiles(target, true).then(
      (list) => setIgnored(list ?? []),
      () => {}
    )
    // One folder for as long as the dialog is open.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const { line, column } = parse(typed)
  const found = useMemo(() => {
    const here = new Set(files ?? [])
    return find(
      parse(typed).words,
      files ?? [],
      ignored,
      // A recent file may be gone since.
      recents.filter((path) => here.has(path) || ignored.includes(path))
    )
  }, [typed, files, ignored, recents])
  // The best match, until the keys or the pointer pick another of the ones shown.
  const value = found.some((f) => f.path === moved) ? moved : (found[0]?.path ?? '')
  /** Opens a file, in this group or in a new one beside it. */
  const pick = (path: string, side = false) => {
    close()
    openAt(target, path, line, column, side)
  }
  return (
    <CommandDialog
      open
      onOpenChange={(o) => !o && close()}
      surface="palette"
      shouldFilter={false}
      title={t('quickOpen.title')}
      description={t('quickOpen.placeholder')}
      contentClassName="top-[min(10%,4rem)] w-[640px] max-w-[96vw] overflow-hidden"
      commandProps={{
        label: t('quickOpen.placeholder'),
        value,
        onValueChange: setMoved,
        loop: true,
        onKeyDown: (e) => {
          if (e.key === 'Enter' && modHeld(e.nativeEvent) && value) {
            e.preventDefault()
            pick(value, true)
          }
        },
        className: 'bg-transparent'
      }}
    >
      <CommandInput
        variant="palette"
        value={typed}
        onValueChange={(v) => {
          setTyped(v)
          setMoved('')
        }}
        placeholder={t('quickOpen.placeholder')}
        className="h-11 text-sm"
      />
      <CommandList variant="palette" label={t('quickOpen.title')} className="max-h-[420px] p-1.5">
        {found.length === 0 && (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            {t(
              files === undefined
                ? 'chat.mention.loading'
                : files === null
                  ? 'changes.filesNotRepo'
                  : 'quickOpen.none'
            )}
          </p>
        )}
        {found.map((f) => (
          <CommandItem
            key={f.path}
            value={f.path}
            onSelect={() => pick(f.path)}
            className="gap-2.5 px-3 py-1.5"
          >
            <FileName found={f} />
          </CommandItem>
        ))}
      </CommandList>
      <div className="flex items-center gap-3 border-t border-border/60 px-4 py-2 text-[10.5px] text-muted-foreground">
        <Hint k={t('jump.keys.enter')} label={t('jump.footer.open')} />
        <Hint k={`${modLabel}${t('jump.keys.enter')}`} label={t('quickOpen.toSide')} />
        {line !== undefined && <span className="ml-auto">{t('quickOpen.line', { line })}</span>}
      </div>
    </CommandDialog>
  )
}

/** A file's name, then its folder, each with what matched marked, and why it is where it is. */
function FileName({ found }: { found: Found }) {
  const { t } = useTranslation()
  const { path, ranges } = found
  const name = path.lastIndexOf('/') + 1
  /** The ranges inside `from`–`to`, counted from `from`. */
  const within = (from: number, to: number) =>
    ranges.flatMap(([a, b]): [number, number][] =>
      b > from && a < to ? [[Math.max(a, from) - from, Math.min(b, to) - from]] : []
    )
  return (
    <>
      <span className="flex-none text-[13.5px]">
        <Marked text={path.slice(name)} ranges={within(name, path.length)} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-faint">
        <Marked text={path.slice(0, Math.max(0, name - 1))} ranges={within(0, name - 1)} />
      </span>
      {(found.ignored || found.recent) && (
        <span className="flex-none text-[12px] text-faint">
          {t(found.ignored ? 'quickOpen.ignored' : 'quickOpen.recent')}
        </span>
      )}
    </>
  )
}

/** The ⌘P / Ctrl+P toggle, and the note of what files are opened. */
export function QuickOpen() {
  const [open, setOpen] = useState(false)
  const target = useApp(useShallow(panelTarget))
  useEffect(trackFiles, [])
  useEffect(() => {
    const toggle = () => setOpen((o) => !o)
    const onKey = (e: KeyboardEvent) => {
      if (pressed('quickOpen', e)) {
        // Else the webview prints.
        e.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener(QUICK_OPEN_EVENT, toggle)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(QUICK_OPEN_EVENT, toggle)
    }
  }, [])
  return open && target ? (
    <Open key={targetKey(target)} target={target} close={() => setOpen(false)} />
  ) : null
}
