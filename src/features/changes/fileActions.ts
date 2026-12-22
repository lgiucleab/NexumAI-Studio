/**
 * What the Files tab does to files (Phase 4 §6.5.5). Open tabs and their unsaved text follow a file
 * to its new name; before one goes to the Trash its text is saved.
 */
import { toast } from 'sonner'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import type { GitTarget } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { folderOf, useApp } from '../../stores/app'
import { bufferKey, dropBuffer, moveBuffers, saveBuffer, useBuffers } from '../files/buffers'
import { inFolder, nameOf } from './useFolders'

/** The open buffers of a path, or of the files in it, whichever chat of the folder opened them. */
function buffersOf(target: GitTarget, path: string) {
  const root = folderOf(useApp.getState(), target)
  return Object.values(useBuffers.getState().files).filter(
    (b) =>
      folderOf(useApp.getState(), b.target) === root &&
      (b.path === path || b.path.startsWith(`${path}/`))
  )
}

/** Renames or moves a file or folder, with its open tabs. */
export async function renameFile(target: GitTarget, from: string, to: string) {
  await moveBuffers(
    buffersOf(target, from).map((b) => [
      bufferKey(b.target, b.path),
      to + b.path.slice(from.length)
    ]),
    () => api.filesRename(target, from, to),
    () => useApp.getState().moveFiles(target, from, to)
  )
  void useApp.getState().refreshGit(target)
}

/** Moves a file or folder into another folder; the toast moves it back. `after` runs each time. */
export async function moveInto(target: GitTarget, from: string, folder: string, after: () => void) {
  const to = inFolder(folder, nameOf(from))
  if (to === from) {
    return
  }
  await renameFile(target, from, to)
  after()
  toast(i18n.t('files.moved', { name: nameOf(from) }), {
    action: {
      label: i18n.t('rewind.undo'),
      onClick: () => void renameFile(target, to, from).then(after, toastError)
    }
  })
}

/** Moves a file or folder to the Trash and closes its tabs. False when unsaved text is in the way. */
export async function trashFile(target: GitTarget, path: string): Promise<boolean> {
  const open = buffersOf(target, path)
  for (const b of open) {
    if (!(await saveBuffer(bufferKey(b.target, b.path)))) {
      toast.error(i18n.t('files.unsaved', { path: b.path }))
      return false
    }
  }
  await api.filesTrash(target, path)
  useApp.getState().moveFiles(target, path, null)
  open.forEach((b) => dropBuffer(bufferKey(b.target, b.path)))
  void useApp.getState().refreshGit(target)
  return true
}

/** Copies files dropped from outside into a folder of the project. */
export async function importFiles(target: GitTarget, folder: string, dropped: DataTransfer) {
  // A folder from outside has no bytes to copy.
  if (Array.from(dropped.items ?? []).some((i) => i.webkitGetAsEntry?.()?.isDirectory)) {
    toast.error(i18n.t('terminal.drop.folder'), { id: 'terminal.drop.folder' })
    return
  }
  // The list is emptied once the drop event is over.
  const files = Array.from(dropped.files)
  for (const f of files) {
    await api.filesImport(target, folder, f.name, new Uint8Array(await f.arrayBuffer()))
  }
  void useApp.getState().refreshGit(target)
}
