/** The Files tab's right-click menu: for a file, a folder, or the empty space below them. */
import { useTranslation } from 'react-i18next'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut
} from '../../components/ui/context-menu'
import { isMac, isWindows } from '../../lib/platform'
import type { TreeRow } from './useFolders'

/** What the menu can ask for. */
export type FileAction =
  | 'newFile'
  | 'newFolder'
  | 'rename'
  | 'duplicate'
  | 'find'
  | 'copyPath'
  | 'copyRelative'
  | 'reveal'
  | 'stage'
  | 'discard'
  | 'trash'

/** The keys that work on a row that has the focus. */
export const RENAME_KEY = isMac ? 'Enter' : 'F2'
const LABELS: Partial<Record<FileAction, string>> = isMac
  ? { rename: '↵', find: '⇧⌘F', trash: '⌘⌫' }
  : { rename: 'F2', find: 'Ctrl+Shift+F', trash: 'Del' }

/** The action a key asks for on a row, if any. */
export function keyAction(e: React.KeyboardEvent): FileAction | undefined {
  const mod = isMac ? e.metaKey : e.ctrlKey
  if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
    return 'find'
  }
  if (e.key === RENAME_KEY && !mod && !e.shiftKey) {
    return 'rename'
  }
  return (isMac ? mod && e.key === 'Backspace' : e.key === 'Delete') ? 'trash' : undefined
}

/** The menu for `row` (null: no row); `changed` offers git's two. */
export function FileMenu({
  row,
  changed,
  here,
  onAction,
  onClosed
}: {
  row: TreeRow | null
  changed: boolean
  /** The files are on this computer, where the file manager can show them. */
  here: boolean
  onAction: (action: FileAction) => void
  /** Before the focus goes back; true keeps it where it is. */
  onClosed: () => boolean
}) {
  const { t } = useTranslation()
  const item = (action: FileAction, label: string) => (
    <ContextMenuItem
      variant={action === 'trash' ? 'destructive' : 'default'}
      onSelect={() => onAction(action)}
    >
      {label}
      {LABELS[action] && <ContextMenuShortcut>{LABELS[action]}</ContextMenuShortcut>}
    </ContextMenuItem>
  )
  return (
    <ContextMenuContent onCloseAutoFocus={(e) => onClosed() && e.preventDefault()}>
      {item('newFile', t('files.newFile'))}
      {item('newFolder', t('files.newFolder'))}
      <ContextMenuSeparator />
      {row && item('rename', t('files.rename'))}
      {row && item('duplicate', t('files.duplicate'))}
      {item('find', t('files.find.inFolder'))}
      {row && (
        <>
          <ContextMenuSeparator />
          {item('copyPath', t('files.copyPath'))}
          {item('copyRelative', t('files.copyRelative'))}
          {here &&
            item(
              'reveal',
              isMac
                ? t('files.revealMac')
                : isWindows
                  ? t('files.revealWindows')
                  : t('files.revealLinux')
            )}
          {changed && (
            <>
              <ContextMenuSeparator />
              {item('stage', t('scm.stage'))}
              {item('discard', t('files.discard'))}
            </>
          )}
          <ContextMenuSeparator />
          {item('trash', t('files.trash'))}
        </>
      )}
    </ContextMenuContent>
  )
}
