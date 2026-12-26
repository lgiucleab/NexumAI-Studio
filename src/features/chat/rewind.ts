/** "Rewind to here" (Phase 4 §6.2.3): takes a chat back to one of its messages, and undoes that. */
import { toast } from 'sonner'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import { toastError } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { dropFromComposer, fillComposer } from './mentions'
import { fromStored } from './transcript'

/** The message a rewind goes back to: its place among the chat's sent messages, and its text. */
export type RewindTarget = { sessionId: string; index: number; text: string }

/** How long the toast with Undo stays (ms). */
const UNDO_MS = 8_000

/** Shows the chat (and its files' git state) as it is stored now. */
async function reload(sessionId: string) {
  const history = await api.sessionsMessages(sessionId)
  useApp.setState((s) => ({ events: { ...s.events, [sessionId]: fromStored(history) } }))
  void useApp.getState().refreshGit({ sessionId })
}

/** Brings back what the last rewind removed, and takes the message out of the composer again. */
async function undo({ sessionId, text }: RewindTarget, attached: string[]) {
  try {
    await api.rewindUndo(sessionId)
    dropFromComposer(sessionId, text, attached)
    await reload(sessionId)
  } catch (e) {
    toastError(e as api.ApiError)
  }
}

/** Goes back to just before the message, whose text and files return to the composer. */
export async function rewind(target: RewindTarget, files: boolean): Promise<void> {
  const { sessionId, index, text } = target
  try {
    const attached = await api.rewindRun(sessionId, index, text, files)
    fillComposer(sessionId, text, attached)
    toast(i18n.t(files ? 'rewind.doneFiles' : 'rewind.done'), {
      duration: UNDO_MS,
      action: { label: i18n.t('rewind.undo'), onClick: () => void undo(target, attached) }
    })
    await reload(sessionId)
  } catch (e) {
    toastError(e as api.ApiError)
  }
}
