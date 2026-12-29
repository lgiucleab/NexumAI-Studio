/**
 * The card after a reply that changed files: the files in their folders, each with its +/− (new
 * files in green with an "A"), "Show N more", "View changes" and Undo, which
 * asks first and puts the reply's files back as they were before it.
 */
import { Button } from '@/components/ui/button'
import { Folder } from 'lucide-react'
import { useContext, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronIcon, CodeIcon } from '../../components/icons'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import type { ApiError } from '../../lib/api'
import { cn } from '../../lib/cn'
import { ChatFiles } from './chatFiles'
import { treeRows } from './fileTree'
import type { ChangedFile, Item } from './transcript'

/** Signs before the line counts: punctuation, not translatable strings. */
const PLUS = '+'
const MINUS = '−'
const ADDED = 'A'
/** Files shown before "Show N more". */
const SHOWN = 8

type Changes = Extract<Item, { kind: 'changes' }>

/** +n −n, the − left out at zero. */
export function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <>
      <span className="text-green">{PLUS + added}</span>
      {removed > 0 && <span className="text-red">{MINUS + removed}</span>}
    </>
  )
}

/** Room before a row, by how deep it is. */
const indent = (depth: number) => ({ paddingLeft: 16 + depth * 18 })

/** One file row. */
function Row({ file, depth, onOpen }: { file: ChangedFile; depth: number; onOpen?: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      title={file.path}
      style={indent(depth)}
      className="flex w-full items-center gap-2.5 py-1 pr-4 text-left enabled:hover:bg-default"
    >
      <CodeIcon className="flex-none text-faint" />
      <span className={cn('min-w-0 truncate', file.created && 'text-green')}>{file.name}</span>
      <span className="ml-auto flex flex-none gap-2.5 tabular-nums">
        {file.created && <span className="text-green">{ADDED}</span>}
        <Counts added={file.added} removed={file.removed} />
      </span>
    </button>
  )
}

/** The card. Without `onOpenDiff` (phone) rows don't open; without `onUndo` there is no Undo. */
export function ChangedFiles({
  item,
  onOpenDiff,
  onUndo
}: {
  item: Changes
  onOpenDiff?: () => void
  onUndo?: (diffs: Changes['diffs']) => Promise<void>
}) {
  const { t } = useTranslation()
  const [all, setAll] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [closed, setClosed] = useState<string[]>([])
  const root = useContext(ChatFiles)?.root
  const rows = useMemo(() => treeRows(item.list, root), [item.list, root])
  // Its first files, with the folders they are in.
  const cut = rows.filter((r) => r.file)[SHOWN]
  const shown = (all || !cut ? rows : rows.slice(0, rows.indexOf(cut))).filter(
    (r) => !closed.some((id) => r.above.startsWith(`${id}/`))
  )

  const undo = async () => {
    if (!onUndo) {
      return
    }
    setState('busy')
    setError(null)
    try {
      await onUndo(item.diffs)
      setState('done')
      setConfirm(false)
    } catch (e) {
      const err = e as ApiError
      setError(
        err.code === 'undo.changed'
          ? t('chat.undo.changed', { name: err.message })
          : t('chat.undo.failed')
      )
      setState('idle')
    }
  }

  return (
    <div className="overflow-hidden rounded-[14px] border border-border bg-surface text-[14px] animate-rise">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
        <span>{t('chat.changedFiles', { count: item.files })}</span>
        {onUndo &&
          (state === 'done' ? (
            <span className="text-muted-foreground">{t('chat.undo.done')}</span>
          ) : (
            <Popover open={confirm} onOpenChange={setConfirm}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="-my-0.5 h-6 text-muted-foreground hover:text-foreground"
                >
                  {t('chat.undo.button')}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-3 text-[14px] leading-snug">
                <p>{t('chat.undo.confirm', { count: item.files })}</p>
                {error && <p className="mt-2 text-red">{error}</p>}
                <div className="mt-3 flex justify-end gap-1.5">
                  <Button
                    type="button"
                    onClick={() => setConfirm(false)}
                    variant="ghost"
                    size="toolbar"
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    type="button"
                    disabled={state === 'busy'}
                    onClick={() => void undo()}
                    size="toolbar"
                  >
                    {t('chat.undo.go')}
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          ))}
      </div>
      <div className="py-1.5">
        {shown.map((r) =>
          r.file ? (
            <Row key={r.id} file={r.file} depth={r.depth} onOpen={onOpenDiff} />
          ) : (
            <button
              key={r.id}
              type="button"
              aria-expanded={!closed.includes(r.id)}
              style={indent(r.depth)}
              onClick={() =>
                setClosed((c) => (c.includes(r.id) ? c.filter((id) => id !== r.id) : [...c, r.id]))
              }
              className="flex w-full items-center gap-2.5 py-1 pr-4 text-left text-muted-foreground hover:bg-default"
            >
              <Folder aria-hidden className="size-3.5 flex-none" />
              <span className="min-w-0 truncate">{r.name}</span>
              <ChevronIcon
                className={cn(
                  'text-faint transition-transform',
                  !closed.includes(r.id) && 'rotate-90'
                )}
              />
            </button>
          )
        )}
        {!all && item.list.length > SHOWN && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="py-1.5 pl-4 text-muted-foreground hover:text-foreground"
          >
            {t('chat.showMore', { count: item.list.length - SHOWN })}
          </button>
        )}
      </div>
      {onOpenDiff && (
        <button
          type="button"
          onClick={onOpenDiff}
          className="flex w-full gap-2.5 border-t border-border px-4 pt-2.5 pb-3 text-left tabular-nums hover:[&>span:first-child]:underline"
        >
          <span>{t('chat.viewChanges')}</span>
          <Counts added={item.added} removed={item.removed} />
        </button>
      )}
    </div>
  )
}
