/**
 * "Send to an agent" (Phase 4 §6.4): a message the app wrote (a failed check's log, a hook's
 * output, a review comment) is shown first, can be changed, and goes to a chat that works in the
 * same folder, or to a new one there. Nothing is sent before the user presses Send.
 */
import { toast } from 'sonner'
import { create } from 'zustand'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import type { ApiError, GitTarget, Session } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { findSession, useApp, accountOf } from '../../stores/app'
import { terminals } from '../terminals/registry'
import { useFollowUps } from '../../stores/followUps'

/** What the dialog asks about. */
export type SendRequest = {
  /** The dialog's title, and a new chat's. */
  title: string
  /** The line under it. */
  hint: string
  text: string
  /** The folder it is about. */
  target: GitTarget
  /** Runs once the message went out. */
  onSent?: () => void
}

/** The open request; null while the dialog is closed. */
export const useSend = create<{ request: SendRequest | null }>()(() => ({ request: null }))

/** Opens the dialog. */
export function askToSend(request: SendRequest): void {
  useSend.setState({ request })
}

/** The chats that work in the target's folder: its own first. */
export function chatsIn(sessions: Record<string, Session[]>, target: GitTarget): Session[] {
  const own =
    'sessionId' in target
      ? Object.values(sessions)
          .flat()
          .find((s) => s.id === target.sessionId)
      : undefined
  const projectId = own?.projectId ?? ('projectId' in target ? target.projectId : '')
  const folder = own?.worktreePath ?? null
  return (sessions[projectId] ?? [])
    .filter((s) => s.worktreePath === folder && s.archivedAt === null && !s.originDevice)
    .sort((a, b) => Number(b.id === own?.id) - Number(a.id === own?.id))
}

/** Text from elsewhere between tags; one inside it can't end the quote early. */
export function fence(tag: string, text: string): string {
  return `<${tag}>\n${text.replaceAll(`</${tag}`, `<\\/${tag}`)}\n</${tag}>`
}

/**
 * Sends to a chat; one at work gets it as a follow-up, and one open as a terminal has it typed at
 * its prompt. False when it failed (a toast says why).
 */
export async function sendTo(session: Session, text: string): Promise<boolean> {
  const terminal = `cli:${session.id}`
  if (terminals.isRunning(terminal)) {
    // Enter is the user's: the agent there may be asking something, and Enter would answer it.
    await terminals.type(terminal, text, false)
    await useApp.getState().open({ kind: 'session', id: session.id, view: 'cli' })
    return true
  }
  const ok =
    session.status === 'running'
      ? await useFollowUps.getState().add(session.id, text, [])
      : await useApp.getState().send({ sessionId: session.id }, text)
  if (ok) {
    toast.success(i18n.t('send.sent', { title: session.title }), {
      action: {
        label: i18n.t('send.open'),
        onClick: () =>
          void useApp.getState().open({ kind: 'session', id: session.id, view: 'chat' })
      }
    })
  }
  return ok
}

/** Makes a chat of `accountId` in the target's folder and sends to it. */
export async function sendToNew(
  accountId: string,
  request: SendRequest,
  text: string
): Promise<boolean> {
  const app = useApp.getState()
  const { target } = request
  const own = 'sessionId' in target ? findSession(app, target.sessionId) : undefined
  const projectId = own?.projectId ?? ('projectId' in target ? target.projectId : null)
  const account = accountOf(app, accountId)
  if (!projectId || !account) {
    return false
  }
  try {
    const session = await api.sessionsCreate({
      projectId,
      accountId,
      client: account.client,
      title: request.title,
      model: null,
      effort: null,
      permissionMode: null,
      useWorktree: false,
      worktreePath: own?.worktreePath ?? undefined
    })
    app.addSession(session)
    return await sendTo(session, text)
  } catch (e) {
    toastError(e as ApiError)
    return false
  }
}
