/** The Files tab's rows: a file or folder with its git colour, and the field that names one. */
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AtSignIcon } from 'lucide-react'
import { ChevronIcon, OpenIcon } from '../../components/icons'
import { cn } from '../../lib/cn'
import type { TreeRow } from './useFolders'

/** The colour of git's letter: new, gone, else changed. */
export const letterClass = (letter: string | undefined) =>
  !letter ? '' : 'AU'.includes(letter) ? 'text-green' : letter === 'D' ? 'text-red' : 'text-caution'

/** How far a row at `depth` is moved in; a file's name lines up with a folder's. */
const indent = (depth: number, folder: boolean) => 6 + depth * 12 + (folder ? 0 : 14)

/** Props: the row, its git letter, whether it is picked or a drop target, and what its parts do. */
type Props = {
  row: TreeRow
  letter?: string
  open: boolean
  picked: boolean
  onPick: () => void
  onDragStart: (e: React.DragEvent) => void
  onKeyDown: (e: React.KeyboardEvent) => void
  onMention?: () => void
  /** Opens it in the system's app; left out for a host's file. */
  onOpen?: () => void
}

/** One file or folder. */
export function FileRow(p: Props) {
  const { t } = useTranslation()
  const { path, label, depth, folder, dim } = p.row
  const button =
    '-my-1 grid size-6 flex-none place-items-center rounded text-faint opacity-0 group-hover:opacity-100 hover:bg-background hover:text-foreground focus:opacity-100'
  return (
    <div
      data-path={path}
      className={cn(
        'group flex items-center gap-1.5 rounded-[5px] pr-1.5 hover:bg-default',
        p.picked && 'bg-default'
      )}
    >
      <button
        type="button"
        aria-expanded={folder ? p.open : undefined}
        onClick={p.onPick}
        onKeyDown={p.onKeyDown}
        // Onto a folder it moves; onto a tab group it opens a preview; a terminal types its path.
        draggable
        onDragStart={p.onDragStart}
        className="flex min-w-0 flex-1 items-center gap-1.5 py-[2px] text-left"
        style={{ paddingLeft: indent(depth, folder) }}
      >
        {folder && (
          <ChevronIcon
            width={10}
            height={10}
            className={cn('flex-none text-faint', p.open && 'rotate-90')}
          />
        )}
        <span
          className={cn(
            'flex-1 truncate font-mono',
            dim ? 'text-faint' : letterClass(p.letter) || (folder && 'text-muted-foreground')
          )}
        >
          {label}
        </span>
        {p.letter && (
          <span
            // A folder only repeats what its files say.
            aria-hidden={folder || undefined}
            className={cn('w-3 text-center text-[12px] font-semibold', letterClass(p.letter))}
          >
            {p.letter}
          </span>
        )}
      </button>
      {!folder && p.onMention && (
        <button
          type="button"
          aria-label={`${t('changes.mention')} ${path}`}
          title={t('changes.mention')}
          onClick={p.onMention}
          className={button}
        >
          <AtSignIcon aria-hidden size={12} />
        </button>
      )}
      {!folder && p.onOpen && (
        <button
          type="button"
          aria-label={`${t('changes.openFile')} ${path}`}
          title={t('changes.openFile')}
          onClick={p.onOpen}
          className={button}
        >
          <OpenIcon width={12} height={12} />
        </button>
      )}
    </div>
  )
}

/**
 * The field that names a new file or renames one. Enter or leaving it keeps the name, Escape
 * doesn't. `onName` answers false when the name can't be used: the field stays.
 */
export function NameRow({
  depth,
  folder,
  name,
  onName,
  onCancel
}: {
  depth: number
  folder: boolean
  name: string
  onName: (name: string) => Promise<boolean>
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const [value, setValue] = useState(name)
  // Enter, then losing the focus, is one answer.
  const busy = useRef(false)
  const keep = async (stay: boolean) => {
    if (busy.current) {
      return
    }
    busy.current = true
    const next = value.trim()
    if (!next || next === name) {
      return onCancel()
    }
    const done = await onName(next)
    busy.current = false
    if (!done && !stay) {
      onCancel()
    }
  }
  return (
    <div className="flex py-[1px] pr-1.5" style={{ paddingLeft: indent(depth, folder) }}>
      <input
        autoFocus
        value={value}
        aria-label={t('files.name')}
        spellCheck={false}
        onFocus={(e) => {
          const dot = folder ? -1 : name.lastIndexOf('.')
          e.target.setSelectionRange(0, dot > 0 ? dot : name.length)
        }}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void keep(false)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing) {
            return
          }
          if (e.key === 'Enter') {
            void keep(true)
          } else if (e.key === 'Escape') {
            busy.current = true
            onCancel()
          }
        }}
        className="min-w-0 flex-1 rounded-[4px] border border-focus bg-background px-1 font-mono outline-none"
      />
    </div>
  )
}
