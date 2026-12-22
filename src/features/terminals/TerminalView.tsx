/**
 * A pane body that shows one of the registry's terminals. Unmounting only
 * hides the terminal; its program keeps running until the registry kills it.
 * Around it, Orca's terminal extras (spec Phase 3 item 12): ⌘F find, the link
 * popover, the right-click menu, and file drop and image paste, which type
 * the file's quoted path at the prompt.
 */
import {
  useEffect,
  useRef,
  useState,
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
import { openLink, terminalDropStage, type ApiError, type GitTarget } from '../../lib/api'
import { isMac, isWindows } from '../../lib/platform'
import { linkGesture } from '../../lib/terminal/links'
import { absolutePath, quotePath } from '../../lib/terminal/paths'
import { copyText, toastError } from '../../lib/toast'
import { findSession, useApp } from '../../stores/app'
import { addToChat } from '../chat/addToChat'
import { FILE_MIME, droppedFile } from '../panes/drag'
import { QuickCommandsSub } from '../quick/QuickCommandsSub'
import { termImages } from './images'
import { LinkPopover, type LinkClick } from './LinkPopover'
import { terminals } from './registry'
import { TerminalFind } from './TerminalFind'

/** The folder a project file's path is relative to: the chat's worktree, else the project's. */
function rootOf(target: GitTarget): string | null {
  const s = useApp.getState()
  const session = 'sessionId' in target ? findSession(s, target.sessionId) : undefined
  const projectId = 'projectId' in target ? target.projectId : session?.projectId
  return session?.worktreePath ?? s.projects.find((p) => p.id === projectId)?.path ?? null
}

/** Find's shortcut, as the menu shows it. */
const FIND_KEY = isMac ? '⌘F' : 'Ctrl+F'

/** Props: the terminal's key; split and close are offered when the tab can do them. */
type Props = { termKey: string; onSplit?: (edge: 'right' | 'down') => void; onClose?: () => void }

/** Shows the registry's terminal `termKey`. */
export function TerminalView({ termKey, onSplit, onClose }: Props) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  const [find, setFind] = useState(false)
  const [step, setStep] = useState<{ dir: 1 | -1; n: number }>({ dir: 1, n: 0 })
  const [link, setLink] = useState<LinkClick | null>(null)
  const [selected, setSelected] = useState(false)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    terminals.attach(termKey, box.current!)
    // A plain click asks; ⌘-click opens here, ⇧⌘-click in the system browser.
    const off = terminals.onLink(termKey, (event, uri) => {
      const gesture = linkGesture(event, isMac)
      if (gesture === 'builtin') {
        useApp.getState().openBrowser(uri)
      } else if (gesture === 'system') {
        void openLink(uri)
      } else if (gesture === 'popover') {
        setLink({ uri, x: event.clientX, y: event.clientY })
      }
    })
    return () => {
      off()
      terminals.detach(termKey)
    }
  }, [termKey])

  /** Types `paths`, quoted, at the prompt (not run), and gives the terminal the keyboard. */
  const type = (paths: string[]) => {
    if (paths.length > 0) {
      terminals.paste(termKey, `${paths.map((p) => quotePath(p, isWindows)).join(' ')} `)
      terminals.focus(termKey)
    }
  }

  /** Copies an outside file into the drop folder; an image also gets a chip. */
  const stage = async (file: File, name: string, pasted: boolean) => {
    const path = await terminalDropStage(name, new Uint8Array(await file.arrayBuffer()))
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
      const root = rootOf(file.target)
      return type(root ? [absolutePath(root, file.path)] : [])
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

  /** A paste holding an image and no text: the image is saved and its path typed. */
  const onPaste = (e: ClipboardEvent) => {
    const image = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'))
    if (!image || e.clipboardData.getData('text/plain')) {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    const ext = image.type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'
    stage(image, `pasted-${Date.now()}.${ext}`, true).then(
      (path) => type([path]),
      (err) => toastError(err as ApiError)
    )
  }

  /** ⌘F (Ctrl+F elsewhere) opens find; ⌘G / ⇧⌘G step through matches while it is open. */
  const onKeyDown = (e: KeyboardEvent) => {
    const mod = isMac ? e.metaKey : e.ctrlKey
    if (!mod || e.altKey) {
      return
    }
    if (e.code === 'KeyF' && !e.shiftKey) {
      e.preventDefault()
      e.stopPropagation()
      setFind(true)
    } else if (e.code === 'KeyG' && find) {
      e.preventDefault()
      e.stopPropagation()
      setStep((s) => ({ dir: e.shiftKey ? -1 : 1, n: s.n + 1 }))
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
          <ContextMenuItem
            onSelect={act(
              () =>
                void navigator.clipboard
                  .readText()
                  .then((text) => text && terminals.paste(termKey, text))
            )}
          >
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
            <ContextMenuShortcut>{FIND_KEY}</ContextMenuShortcut>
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
          search={terminals.search(termKey)}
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
      <LinkPopover
        link={link}
        onClose={() => setLink(null)}
        onBuiltin={(uri) => useApp.getState().openBrowser(uri)}
        onSystem={(uri) => void openLink(uri)}
        onCopy={(uri) => void copyText(uri)}
      />
    </div>
  )
}
