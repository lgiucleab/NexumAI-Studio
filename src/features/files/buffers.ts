/**
 * The open files' text (Phase 4 §6.5.1): one buffer per file, shared by every tab that shows it.
 * It saves by itself, never over a version it hasn't seen (an agent may write the same file), and
 * keeps text it could not save in the app's database until it is saved or thrown away.
 */
import { toast } from 'sonner'
import { create } from 'zustand'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import type { ApiError, GitTarget } from '../../lib/api'
import { useEditorPrefs } from '../../lib/editor-prefs'
import { toastError } from '../../lib/toast'
import { targetKey, useApp } from '../../stores/app'

/** One open file. */
export type FileBuffer = {
  target: GitTarget
  path: string
  /** What the file held when last read or written; null once it is gone. */
  disk: string | null
  /** The text as the user sees it. */
  text: string
  /** The file changed on disk under unsaved text: nothing is saved until the user chooses. */
  conflict: boolean
  saving: boolean
}

/** How long the typing rests before an autosave. */
export const AUTOSAVE_MS = 1000

/** The open files, by `bufferKey`; and the tab whose closing waits for an answer. */
export const useBuffers = create<{
  files: Record<string, FileBuffer>
  closing: { tab: string; key: string } | null
}>()(() => ({ files: {}, closing: null }))

/** A file's name in the store. */
export const bufferKey = (target: GitTarget, path: string) => `${targetKey(target)}|${path}`

/** Whether a buffer holds text that isn't in its file. */
export const unsaved = (b: FileBuffer | undefined) => !!b && b.text !== b.disk

const get = (key: string): FileBuffer | undefined => useBuffers.getState().files[key]

/** Changes one buffer, if it is still open. */
function patch(key: string, change: Partial<FileBuffer>) {
  useBuffers.setState((s) => {
    const b = s.files[key]
    return b ? { files: { ...s.files, [key]: { ...b, ...change } } } : s
  })
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()
/** Saves under way, so a second one waits its turn. */
const running = new Map<string, Promise<boolean>>()
/** Files with a draft in the database. */
const drafted = new Set<string>()

/** Stops a waiting autosave. */
function cancel(key: string) {
  clearTimeout(timers.get(key))
  timers.delete(key)
}

/** Opens a file: its buffer if some tab has it, else its text, with a draft kept from before. */
export async function openBuffer(target: GitTarget, path: string): Promise<void> {
  const key = bufferKey(target, path)
  if (get(key)) {
    return checkDisk(key)
  }
  const [read, draft] = await Promise.all([
    api.filesRead(target, path).then(
      (text) => ({ text }),
      (error: ApiError) => ({ error })
    ),
    api.filesDraft(target, path).catch(() => null)
  ])
  if (get(key)) {
    return
  }
  if (draft) {
    drafted.add(key)
  }
  const disk = 'text' in read ? read.text : null
  // Unsaved text outlives its file; without any there is nothing to show.
  if ('error' in read && !draft) {
    throw read.error
  }
  const text = draft?.text ?? disk ?? ''
  const file = {
    target,
    path,
    disk,
    text,
    conflict: !!draft && draft.base !== disk && text !== disk,
    saving: false
  }
  useBuffers.setState((s) => ({ files: { ...s.files, [key]: file } }))
  settle(key)
}

/** The user changed the text. */
export function editBuffer(key: string, text: string) {
  const b = get(key)
  if (!b || b.text === text) {
    return
  }
  patch(key, { text })
  settle(key)
}

/** After a change: saves soon, or keeps the text in the database when it can't be saved by itself. */
function settle(key: string) {
  cancel(key)
  const b = get(key)
  if (!b) {
    return
  }
  if (!unsaved(b)) {
    patch(key, { conflict: false })
    void keepDraft(key)
    return
  }
  const saves = useEditorPrefs.getState().autosave && !b.conflict
  timers.set(
    key,
    setTimeout(() => void (saves ? saveBuffer(key) : keepDraft(key)), AUTOSAVE_MS)
  )
}

/** Writes the draft of an unsaved file, or removes that of a saved one. */
async function keepDraft(key: string): Promise<void> {
  const b = get(key)
  if (!b) {
    return
  }
  if (unsaved(b)) {
    drafted.add(key)
    await api
      // Under a conflict no base: the user still has to choose when it is opened again.
      .filesKeepDraft(b.target, b.path, { text: b.text, base: b.conflict ? '' : (b.disk ?? '') })
      .catch(toastError)
  } else if (drafted.delete(key)) {
    await api.filesKeepDraft(b.target, b.path, null).catch(toastError)
  }
}

/** The text to save: formatted when the project has a formatter, else as it was typed. */
async function formatted(key: string, b: FileBuffer): Promise<string> {
  const text = await api.filesFormat(b.target, b.path, b.text).catch((e: ApiError) => {
    toast.error(i18n.t('editor.formatFailed', { path: b.path }), {
      id: `format:${key}`,
      description: e.message
    })
    return null
  })
  // Typed on meanwhile: that text comes first, and the next save formats it.
  if (text === null || get(key)?.text !== b.text) {
    return b.text
  }
  patch(key, { text })
  return text
}

/**
 * Saves a file now; true once its text is on disk. `overwrite` replaces whatever the file holds,
 * which only the user may ask for.
 */
export async function saveBuffer(key: string, overwrite = false): Promise<boolean> {
  cancel(key)
  await running.get(key)
  const b = get(key)
  if (!b || !unsaved(b)) {
    return true
  }
  if (b.conflict && !overwrite) {
    return false
  }
  const save = (async () => {
    patch(key, { saving: true })
    const text = await formatted(key, b)
    try {
      await api.filesSave(b.target, b.path, text, overwrite ? null : b.disk)
    } catch (e) {
      const error = e as ApiError
      patch(key, { saving: false, conflict: error.code === 'file.changed' })
      if (error.code !== 'file.changed') {
        toastError(error)
      }
      await keepDraft(key)
      return false
    }
    patch(key, { disk: text, conflict: false, saving: false })
    // Typed on while it was being written: that goes next.
    settle(key)
    void useApp.getState().refreshGit(b.target)
    return !unsaved(get(key))
  })()
  running.set(key, save)
  try {
    return await save
  } finally {
    running.delete(key)
  }
}

/** Reads the file again: an unchanged tab follows it, one with unsaved text gets the warning. */
export async function checkDisk(key: string): Promise<void> {
  const before = get(key)
  if (!before || before.saving) {
    return
  }
  const disk = await api.filesRead(before.target, before.path).catch((e: ApiError) =>
    // Only a file that isn't there any more counts as changed; a failed read says nothing.
    e.code === 'command.bad_path' ? null : undefined
  )
  const b = get(key)
  // Saved or read by someone else meanwhile: what was read here is older.
  if (!b || b.saving || b.disk !== before.disk || disk === undefined || disk === b.disk) {
    return
  }
  if (b.text === disk) {
    patch(key, { disk })
    settle(key)
  } else if (unsaved(b)) {
    cancel(key)
    // A file that was gone is back: its text can be compared and taken again.
    patch(key, { conflict: true, ...(b.disk === null && { disk }) })
    void keepDraft(key)
  } else if (disk !== null) {
    patch(key, { disk, text: disk })
  } else {
    // Gone: its text stays, as unsaved, for "Overwrite" to bring back.
    patch(key, { disk, conflict: true })
  }
}

/** What the file holds now, to compare with; '' once it is gone. */
export const readDisk = (b: FileBuffer): Promise<string> =>
  api.filesRead(b.target, b.path).catch(() => '')

/** Takes the file's text, dropping the unsaved one; the toast brings it back. */
export async function reloadBuffer(key: string): Promise<void> {
  const b = get(key)
  if (!b) {
    return
  }
  try {
    const disk = await api.filesRead(b.target, b.path)
    const { text } = get(key) ?? b
    patch(key, { disk, text: disk, conflict: false })
    settle(key)
    toast(i18n.t('editor.reloaded'), {
      action: {
        label: i18n.t('rewind.undo'),
        onClick: () => {
          // Still not the file's text, so the choice is asked again.
          patch(key, { text, conflict: true })
          void keepDraft(key)
        }
      }
    })
  } catch (e) {
    toastError(e as ApiError)
  }
}

/** Keeps the user's text for now: the next save replaces what the file holds at this moment. */
export async function keepEdits(key: string): Promise<void> {
  const b = get(key)
  if (b) {
    const disk = await api.filesRead(b.target, b.path).catch(() => null)
    patch(key, { disk, conflict: disk === null })
    void keepDraft(key)
  }
}

/** Before a file's tab moves to another window: saves it, or keeps its text as a draft there. */
export async function stashBuffer(key: string): Promise<void> {
  const saved = useEditorPrefs.getState().autosave && (await saveBuffer(key))
  cancel(key)
  if (!saved) {
    await keepDraft(key)
  }
}

/** Forgets a file whose tab moved to another window; its draft stays for that one to read. */
export function leaveBuffer(key: string) {
  cancel(key)
  drafted.delete(key)
  useBuffers.setState((s) => {
    const { [key]: _gone, ...files } = s.files
    return { files }
  })
  onDrop.forEach((f) => f(key))
}

/** What to do when a buffer is gone (the editor drops its model and undo history). */
const onDrop = new Set<(key: string) => void>()
/** Listens for buffers that go. */
export const whenDropped = (f: (key: string) => void) => void onDrop.add(f)

/** Forgets a file, with its unsaved text. */
export function dropBuffer(key: string) {
  cancel(key)
  const b = get(key)
  if (!b) {
    return
  }
  if (drafted.delete(key)) {
    void api.filesKeepDraft(b.target, b.path, null).catch(toastError)
  }
  useBuffers.setState((s) => {
    const { [key]: _gone, ...files } = s.files
    return { files }
  })
  onDrop.forEach((f) => f(key))
}

/**
 * Files get new names: `rename` does it on disk, `tabs` in the layout. Their text goes along,
 * saved or not; when the rename fails nothing has changed.
 */
export async function moveBuffers(
  list: [key: string, path: string][],
  rename: () => Promise<void>,
  tabs: () => void
): Promise<void> {
  const before = new Map<string, FileBuffer>()
  for (const [key] of list) {
    cancel(key)
    await running.get(key)
    // A save that ended may have planned the next one.
    cancel(key)
    const b = get(key)
    if (b) {
      before.set(key, b)
    }
  }
  try {
    await rename()
  } catch (e) {
    list.forEach(([key]) => settle(key))
    throw e
  }
  for (const [key, path] of list) {
    const b = before.get(key)
    if (!b) {
      continue
    }
    // Typed on meanwhile; a look at the old name may have called the file gone.
    const file = { ...b, path, text: get(key)?.text ?? b.text }
    const next = bufferKey(b.target, path)
    useBuffers.setState((s) => ({ files: { ...s.files, [next]: file } }))
    if (drafted.has(key)) {
      void keepDraft(next)
    }
    settle(next)
  }
  tabs()
  list.forEach(([key]) => dropBuffer(key))
}
