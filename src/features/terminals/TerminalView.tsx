/**
 * A pane body that shows one of the registry's terminals. Unmounting only
 * hides the terminal; its program keeps running until the registry kills it.
 * Around it, Orca's terminal extras (spec Phase 3 item 12): ⌘F find, the link
 * popover, the right-click menu, and file drop and image paste, which type
 * the file's quoted path at the prompt.
 */
import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import { terminalDropStage, type ApiError } from '../../lib/api'
import { pressed, useKeyText } from '../../lib/keyboard/shortcuts'
import { isWindows } from '../../lib/platform'
import { absolutePath, quotePath } from '../../lib/terminal/paths'
import { copyText, toastError } from '../../lib/toast'
import { ownPath } from '../../lib/place'
import { folderOf, hostOfTarget, useApp } from '../../stores/app'
import { addToChat } from '../chat/addToChat'
import { FILE_MIME, droppedFile } from '../panes/drag'
import { QuickCommandsSub } from '../quick/QuickCommandsSub'
import { termImages } from './images'
import { FollowLink } from '../weblinks/follow'
import { chatOf, pathTarget } from './paths'
import { pathTargets } from '../../lib/terminal/pathLinks'
import { terminals } from './registry'
import { TerminalFind } from './TerminalFind'

/** Props: the terminal's key; split and close are offered when the tab can do them. */
type Props = { termKey: string; onSplit?: (edge: 'right' | 'down') => void; onClose?: () => void }

/** The name a pasted picture is saved under. */
const pastedName = (image: File) =>
  `pasted-${Date.now()}.${image.type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'}`

/** Shows the registry's terminal `termKey`. */
export function TerminalView({ termKey, onSplit, onClose }: Props) {
  const { t } = useTranslation()
  const findKeys = useKeyText('find')
  const box = useRef<HTMLDivElement>(null)
  const [find, setFind] = useState(false)
  // Loads after the terminal shows, so find can be open before it.
  const search = useSyncExternalStore(terminals.onSearch, () => terminals.search(termKey))
  const [step, setStep] = useState<{ dir: 1 | -1; n: number }>({ dir: 1, n: 0 })
  const follow = useContext(FollowLink)
  const [selected, setSelected] = useState(false)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    terminals.attach(termKey, box.current!)
    const off = terminals.onLink(termKey, (event, uri) => follow?.(event, uri))
    return () => {
      off()
      terminals.detach(termKey)
    }
  }, [termKey, follow])

  /** The chat this terminal was opened in, if any. */
  const chat = () => chatOf(termKey)

  /** The host this terminal is on; null on this computer. */
  const there = () => {
    const sessionId = chat()
    return sessionId ? hostOfTarget(useApp.getState(), { sessionId }) : null
  }

  useEffect(() => {
    pathTargets.set(termKey, pathTarget(termKey))
    return () => void pathTargets.delete(termKey)
  }, [termKey])

  /** Types `paths`, quoted, at the prompt (not run), and gives the terminal the keyboard. */
  const type = (paths: string[]) => {
    if (paths.length > 0) {
      const windows = isWindows && !there()
      terminals.paste(termKey, `${paths.map((p) => quotePath(p, windows)).join(' ')} `)
      terminals.focus(termKey)
    }
  }

  /** Copies an outside file into the drop folder; an image also gets a chip. */
  const stage = async (file: File, name: string, pasted: boolean) => {
    const path = await terminalDropStage(name, new Uint8Array(await file.arrayBuffer()), chat())
    if (file.type.startsWith('image/')) {
      const url = URL.createObjectURL(file)
      termImages.add(termKey, { name, path, size: file.size, url, pasted })
    }
    return path
  }

  /** A drop: a Files-tool file types its real path; outside files are copied first. */
  const onDrop = async (dt: DataTransfer) => {
    const file = droppedFile({ dataTransfer: dt } as DragEvent)
    if (file) {
      const root = folderOf(useApp.getState(), file.target)
      return type(root ? [ownPath(absolutePath(root, file.path))] : [])
    }
    // A folder from outside has no bytes to copy.
    if (Array.from(dt.items ?? []).some((i) => i.webkitGetAsEntry?.()?.isDirectory)) {
      return void toast.error(t('terminal.drop.folder'), { id: 'terminal.drop.folder' })
    }
    try {
      type(await Promise.all(Array.from(dt.files, (f) => stage(f, f.name, false))))
    } catch (e) {
      toastError(e as ApiError)
    }
  }

  /** Saves a pasted image and types its path. */
  const pasteImage = (image: File) => {
    return stage(image, pastedName(image), true).then(
      (path) => type([path]),
      (err) => toastError(err as ApiError)
    )
  }

  /** A paste of files: an image alone is saved as a picture, copied files keep their names. */
  const onPaste = (e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files)
    const picture = files.length === 1 && files[0].type.startsWith('image/')
    // A picture that comes with text (from a web page or a sheet) is pasted as its text; a copied
    // file's text is only its name.
    const text = e.clipboardData.getData('text/plain')
    if (files.length === 0 || (text && !files.some((f) => text.includes(f.name)))) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    if (picture && !text) {
      return void pasteImage(files[0])
    }
    Promise.all(files.map((f) => stage(f, f.name, false))).then(type, (err) =>
      toastError(err as ApiError)
    )
  }

  /** Paste from the menu: the clipboard's text, or the picture it holds instead. */
  const pasteFromMenu = async () => {
    const text = await navigator.clipboard.readText().catch(() => '')
    if (text) {
      return terminals.paste(termKey, text)
    }
    const items = await navigator.clipboard.read().catch(() => [])
    for (const item of items) {
      const kind = item.types.find((x) => x.startsWith('image/'))
      if (kind) {
        return pasteImage(new File([await item.getType(kind)], 'image', { type: kind }))
      }
    }
  }

  /** ⌘F (Ctrl+F elsewhere) opens find; ⌘G / ⇧⌘G step through matches while it is open. */
  const onKeyDown = (e: KeyboardEvent) => {
    const back = pressed('findPrevious', e.nativeEvent)
    if (pressed('find', e.nativeEvent)) {
      e.preventDefault()
      e.stopPropagation()
      setFind(true)
    } else if (find && (back || pressed('findNext', e.nativeEvent))) {
      e.preventDefault()
      e.stopPropagation()
      setStep((s) => ({ dir: back ? -1 : 1, n: s.n + 1 }))
    }
  }

  /** Whether a drag carries something a terminal takes. */
  const takes = (e: DragEvent) =>
    Array.from(e.dataTransfer.types).some((t) => t === 'Files' || t === FILE_MIME)
  /** Runs a menu action, then gives the terminal the keyboard back. */
  const act = (fn: () => void) => () => {
    fn()
    terminals.focus(termKey)
  }
  return (
    <div className="relative h-full w-full">
      <ContextMenu onOpenChange={(open) => open && setSelected(!!terminals.selection(termKey))}>
        <ContextMenuTrigger asChild>
          <div
            ref={box}
            data-testid="terminal"
            className="h-full w-full overflow-hidden bg-background"
            onKeyDownCapture={onKeyDown}
            onPasteCapture={onPaste}
            onDragOver={(e) => {
              if (takes(e)) {
                // Ours, not the tab group's: no split zones over a terminal for files.
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = 'copy'
                setDragging(true)
              }
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              setDragging(false)
              if (takes(e)) {
                e.preventDefault()
                e.stopPropagation()
                void onDrop(e.dataTransfer)
              }
            }}
          />
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          <ContextMenuItem
            disabled={!selected}
            onSelect={act(() => void copyText(terminals.selection(termKey)))}
          >
            {t('terminal.menu.copy')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!selected}
            onSelect={() => addToChat('terminal', terminals.selection(termKey))}
          >
            {t('chat.quote.add')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={act(() => void pasteFromMenu())}>
            {t('terminal.menu.paste')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={act(() => terminals.selectAll(termKey))}>
            {t('terminal.menu.selectAll')}
          </ContextMenuItem>
          <ContextMenuSeparator />
          {/* A CLI view runs an agent, not a shell to type commands into. */}
          {!termKey.startsWith('cli:') && <QuickCommandsSub termKey={termKey} />}
          <ContextMenuItem onSelect={() => setFind(true)}>
            {t('terminal.menu.find')}
            {findKeys && <ContextMenuShortcut>{findKeys}</ContextMenuShortcut>}
          </ContextMenuItem>
          {onSplit && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={() => onSplit('right')}>
                {t('terminal.menu.splitRight')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => onSplit('down')}>
                {t('terminal.menu.splitDown')}
              </ContextMenuItem>
            </>
          )}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={act(() => terminals.clear(termKey))}>
            {t('terminal.menu.clear')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={act(() => terminals.reset(termKey))}>
            {t('terminal.menu.reset')}
          </ContextMenuItem>
          {onClose && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem onSelect={onClose}>{t('terminal.menu.close')}</ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {find && (
        <TerminalFind
          search={search}
          step={step}
          onClose={() => {
            setFind(false)
            terminals.focus(termKey)
          }}
        />
      )}
      {dragging && (
        <div className="pointer-events-none absolute inset-1 grid place-items-center rounded-md border-2 border-dashed border-theme-accent bg-theme-accent/10 text-[13px] text-foreground">
          {t('terminal.drop.hint')}
        </div>
      )}
    </div>
  )
}
