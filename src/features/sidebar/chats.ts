/** What the sidebar and the tray menu both ask of chats: which wait for an answer, and a new one. */
import { useApp } from '../../stores/app'
import { buildTranscript, sessionLine, type TimedEvent } from '../chat/transcript'

/** Opens a new chat of the project. */
export function newChat(projectId: string) {
  // A child chat's draft given up for a plain one.
  useApp.getState().detachDraft()
  void useApp.getState().open({ kind: 'draft', projectId })
}

/** Whether a loaded history has an open permission question, cached per events array. */
const askingCache = new WeakMap<TimedEvent[], boolean>()
export function asking(events: TimedEvent[] | undefined): boolean {
  if (!events) {
    return false
  }
  let v = askingCache.get(events)
  if (v === undefined) {
    v = sessionLine(buildTranscript(events))?.kind === 'needs'
    askingCache.set(events, v)
  }
  return v
}
