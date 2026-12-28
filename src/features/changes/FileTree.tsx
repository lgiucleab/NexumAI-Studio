/**
 * The Files tab's tree (Phase 4 §6.5.5): a folder's files with git colours and a filter. Files and
 * folders are made, renamed, moved by dragging, copied in from outside and put in the Trash here;
 * a folder can be searched. A row also drags as a preview tab, or onto a terminal as its path.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FilePlusIcon, FolderPlusIcon } from 'lucide-react'
import { SearchIcon } from '../../components/icons'
import { ContextMenu, ContextMenuTrigger } from '../../components/ui/context-menu'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import * as api from '../../lib/api'
import type { GitTarget } from '../../lib/api'
import { cn } from '../../lib/cn'
import { absolutePath } from '../../lib/terminal/paths'
import { copyText, toastError } from '../../lib/toast'
import { ownPath } from '../../lib/place'
import { folderOf, hostOfTarget, sameFolder, targetKey, useApp } from '../../stores/app'
import { MAX_ROWS, rank } from '../chat/mentions'
import { FILE_MIME, dragFile, droppedFile } from '../panes/drag'
import { ConfirmDialog, type Confirm } from '../scm/ConfirmDialog'
import { discardConfirm } from '../scm/discard'
import { FileMenu, keyAction, type FileAction } from './FileMenu'
import { FileRow, NameRow } from './FileRow'
import { FindInFolder } from './FindInFolder'
import { useFindFiles } from './findFiles'
import { importFiles, moveInto, renameFile, trashFile } from './fileActions'
import { statusLetters } from './tree'
import { useFileList } from './useFileList'
import { inFolder, nameOf, parentOf, treeRows, useFolders, type TreeRow } from './useFolders'

/** Props: the folder's target, what a file click and its @ button do, and a note above the count. */
type Props = {
  target: GitTarget
  onPick: (path: string) => void
  onMention?: (path: string) => void
  note?: React.ReactNode
}

/** A name being typed: of a new file or folder in `folder`, or of the row `path`. */
type Naming = { folder: string; path?: string; isFolder: boolean }

/** A row as the list shows it: the tree's, or the name field. */
type Shown = TreeRow & { naming?: Naming }

/** A row's key; module-level so the windowed list sees the same function every render. */
const rowKey = (row: Shown) => (row.naming && !row.naming.path ? '\n' : row.path)

/** The folder a new file goes in: the row's own when it is one. */
const folderFor = (row: TreeRow | undefined | null) =>
  !row ? '' : row.folder ? row.path : parentOf(row.path)

/** The tree for one target (key it by the target). */
export function FileTree({ target, onPick, onMention, note }: Props) {
  const { t } = useTranslation()
  const status = useApp((s) => s.git[targetKey(target)])
  const root = useApp((s) => folderOf(s, target)) ?? ''
  // Another app of this computer can't open a host's files.
  const there = useApp((s) => hostOfTarget(s, target))
  const changes = useMemo(() => (status && status !== 'loading' ? status.files : []), [status])
  const letters = useMemo(() => statusLetters(changes), [changes])
  // New or deleted files show up in git's status: the lists are read again when it changes.
  const changed = changes.map((f) => f.path + f.code).join('\n')
  const { folders, open, failed, reload, show, toggle } = useFolders(target, changed)
  const files = useFileList(target, changed)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<TreeRow | null>(null)
  const [menu, setMenu] = useState<TreeRow | null>(null)
  const [naming, setNaming] = useState<Naming | null>(null)
  const [finding, setFinding] = useState<string | null>(null)
  const asked = useFindFiles((s) => s.asked)
  useEffect(() => {
    if (asked) {
      setFinding('')
      useFindFiles.setState({ asked: false })
    }
  }, [asked])
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  // The folder a drag is over; null when none is.
  const [over, setOver] = useState<string | null>(null)
  // The name field takes the focus, not the row the menu came from.
  const keepFocus = useRef(false)
  // The scroller as state: the windowed list needs it once it is attached.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)

  const q = query.trim()
  // The visible rows, flat. Memoized so the windowed list keeps them until something changes.
  const rows = useMemo((): Shown[] => {
    if (q) {
      return rank(files ?? [], q)
        .slice(0, MAX_ROWS)
        .map((path) => ({ path, label: path, depth: 0, folder: false, dim: false }))
    }
    const tree: Shown[] = treeRows(folders, open)
    if (!naming) {
      return tree
    }
    if (naming.path !== undefined) {
      return tree.map((r) => (r.path === naming.path ? { ...r, naming } : r))
    }
    const at = tree.findIndex((r) => r.path === naming.folder)
    const depth = at === -1 ? 0 : tree[at]!.depth + 1
    const field = { path: '', label: '', depth, folder: naming.isFolder, dim: false, naming }
    return [...tree.slice(0, at + 1), field, ...tree.slice(at + 1)]
  }, [q, files, folders, open, naming])

  /** Runs a change, shows the lists again, and tells what went wrong. */
  const run = async (work: () => Promise<unknown>) => {
    try {
      await work()
    } catch (e) {
      toastError(e as api.ApiError)
    }
    await reload()
  }

  /** Shows the field for a new file or folder. */
  const startNew = (row: TreeRow | null, isFolder: boolean) => {
    const folder = folderFor(row)
    setQuery('')
    setFinding(null)
    setNaming({ folder, isFolder })
    if (folder) {
      void show(folder)
    }
  }

  /** Uses the name typed in the field; false when it can't be. */
  const name = async (n: Naming, typed: string): Promise<boolean> => {
    try {
      const path = inFolder(n.folder, typed)
      if (n.path !== undefined) {
        await renameFile(target, n.path, path)
      } else {
        await api.filesCreate(target, path, n.isFolder)
        void useApp.getState().refreshGit(target)
      }
      await show(n.isFolder ? path : parentOf(path))
      setNaming(null)
      setPicked({ path, label: nameOf(path), depth: 0, folder: n.isFolder, dim: false })
      if (n.path === undefined && !n.isFolder) {
        onPick(path)
      }
      return true
    } catch (e) {
      toastError(e as api.ApiError)
      return false
    }
  }

  /** The changed files that are a path, or are in it. */
  const changesIn = (path: string) =>
    changes.filter((f) => f.path === path || f.path.startsWith(`${path}/`))

  /** Does what the menu or a key asked for a row (null: the project's own folder). */
  const act = (action: FileAction, row: TreeRow | null) => {
    if (action === 'newFile' || action === 'newFolder') {
      keepFocus.current = true
      return startNew(row, action === 'newFolder')
    }
    if (action === 'find') {
      keepFocus.current = true
      return setFinding(folderFor(row))
    }
    if (!row) {
      return
    }
    const { path } = row
    const paths = changesIn(path).map((f) => f.path)
    const scm = (op: 'stage' | 'discard') =>
      void run(async () => {
        await api.scmPaths(op, target, paths)
        await useApp.getState().refreshGit(target)
      })
    if (action === 'rename') {
      keepFocus.current = true
      setQuery('')
      void show(parentOf(path))
      setNaming({ folder: parentOf(path), path, isFolder: row.folder })
    } else if (action === 'duplicate') {
      void run(async () => {
        await api.filesDuplicate(target, path)
        void useApp.getState().refreshGit(target)
      })
    } else if (action === 'copyPath') {
      void copyText(ownPath(absolutePath(root, path))).catch(toastError)
    } else if (action === 'copyRelative') {
      void copyText(path).catch(toastError)
    } else if (action === 'reveal') {
      void api.filesReveal(target, path).catch(toastError)
    } else if (action === 'stage') {
      scm('stage')
    } else if (action === 'discard') {
      setConfirm(discardConfirm(t, changesIn(path), nameOf(path), () => scm('discard')))
    } else {
      setConfirm({
        title: t('files.trashTitle', { name: nameOf(path) }),
        text: t('files.trashBody'),
        confirm: t('files.trashConfirm'),
        cancel: t('scm.discardDialog.cancel'),
        danger: true,
        run: () => void run(() => trashFile(target, path))
      })
    }
  }

  /** The folder under the pointer: a folder's row, or the one a file's row is in. */
  const folderAt = (e: React.SyntheticEvent) => {
    const path = (e.target as Element).closest('[data-path]')?.getAttribute('data-path')
    return folderFor(rows.find((r) => r.path === path))
  }

  /** A drop: one of this tab's files moves, files from outside are copied in. */
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setOver(null)
    const folder = folderAt(e)
    const file = droppedFile(e)
    if (!file) {
      const dropped = e.dataTransfer
      return void run(() => importFiles(target, folder, dropped))
    }
    // Another project's file isn't taken from it by a slip of the hand.
    if (sameFolder(useApp.getState(), file.target, target)) {
      void run(() => moveInto(target, file.path, folder, () => void reload()))
    }
  }

  if (finding !== null) {
    return (
      <FindInFolder
        target={target}
        folder={finding}
        name={root.split(/[\\/]/).findLast(Boolean) ?? ''}
        onClose={() => setFinding(null)}
      />
    )
  }
  if (failed && !folders.has('')) {
    return <p className="px-3.5 py-2 text-[13px] text-faint">{failed.message}</p>
  }
  const tools = [
    { label: t('files.newFile'), Icon: FilePlusIcon, run: () => startNew(picked, false) },
    { label: t('files.newFolder'), Icon: FolderPlusIcon, run: () => startNew(picked, true) },
    { label: t('files.find.open'), Icon: SearchIcon, run: () => setFinding(folderFor(picked)) }
  ]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mx-2.5 mb-2 flex items-center gap-1">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('changes.filterFiles')}
          aria-label={t('changes.filterFiles')}
          className="min-w-0 flex-1 rounded-[7px] border border-input bg-background px-2 py-1 text-[13px] outline-none placeholder:text-faint focus:border-focus"
        />
        {tools.map((b) => (
          <button
            key={b.label}
            type="button"
            aria-label={b.label}
            title={b.label}
            onClick={b.run}
            className="grid size-6 flex-none place-items-center rounded-[5px] text-muted-foreground hover:bg-default hover:text-foreground"
          >
            <b.Icon aria-hidden width={14} height={14} />
          </button>
        ))}
      </div>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={setScroller}
            data-testid="file-tree"
            className={cn(
              'min-h-0 flex-1 overflow-y-auto px-1.5 text-[14px]',
              over === '' && 'bg-theme-accent/10'
            )}
            onContextMenuCapture={(e) => {
              const path = (e.target as Element).closest('[data-path]')?.getAttribute('data-path')
              setMenu(rows.find((r) => r.path === path) ?? null)
            }}
            onDragOver={(e) => {
              const kinds = Array.from(e.dataTransfer.types)
              if (kinds.includes(FILE_MIME) || kinds.includes('Files')) {
                e.preventDefault()
                e.dataTransfer.dropEffect = kinds.includes(FILE_MIME) ? 'move' : 'copy'
                setOver(folderAt(e))
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Element | null)) {
                setOver(null)
              }
            }}
            onDrop={onDrop}
          >
            {q && files === null ? (
              <p className="px-2 py-1 text-[13px] text-faint">{t('changes.filesNotRepo')}</p>
            ) : !folders.has('') || (q && files === undefined) ? (
              <DelayedLoadingStatus label={t('chat.mention.loading')} className="px-2" />
            ) : (
              <VirtualizedList
                rows={rows}
                getRowKey={rowKey}
                scrollElement={scroller}
                renderRow={(row) =>
                  row.naming ? (
                    <NameRow
                      key={rowKey(row)}
                      depth={row.depth}
                      folder={row.folder}
                      name={row.label}
                      onName={(typed) => name(row.naming!, typed)}
                      onCancel={() => setNaming(null)}
                    />
                  ) : (
                    <FileRow
                      key={row.path}
                      row={row}
                      letter={letters.get(row.path)}
                      open={open.has(row.path)}
                      picked={
                        over === null ? picked?.path === row.path : row.folder && over === row.path
                      }
                      onPick={() => {
                        setPicked(row)
                        ;(row.folder ? toggle : onPick)(row.path)
                      }}
                      onKeyDown={(e) => {
                        const action = keyAction(e)
                        if (action) {
                          e.preventDefault()
                          act(action, row)
                        }
                      }}
                      onDragStart={(e) => dragFile(e, { target, path: row.path }, row.folder)}
                      onMention={onMention && (() => onMention(row.path))}
                      onOpen={
                        there
                          ? undefined
                          : () => void api.openProjectFile(target, row.path).catch(toastError)
                      }
                    />
                  )
                }
              />
            )}
          </div>
        </ContextMenuTrigger>
        <FileMenu
          row={menu}
          here={!there}
          changed={!!menu && changesIn(menu.path).some((f) => f.unstaged)}
          onAction={(action) => act(action, menu)}
          onClosed={() => {
            const keep = keepFocus.current
            keepFocus.current = false
            return keep
          }}
        />
      </ContextMenu>
      {note}
      <p className="border-t border-border px-3 py-2 text-[13px] text-faint">
        {files && <span className="block">{t('changes.fileCount', { count: files.length })}</span>}
        {t('files.dragHint')}
      </p>
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  )
}
