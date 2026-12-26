/**
 * Create PR in one click (Orca's): commits what goes in, pushes the branch, has the chat's CLI
 * write the texts, and creates the pull request. Steps already done stay done: after a failure
 * the next try goes on from there.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { toast } from 'sonner'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import type { ApiError, GitStatus, GitTarget, NewPr, Session, StackParent } from '../../lib/api'
import { errorText } from '../../lib/toast'
import { targetKey, useApp } from '../../stores/app'
import { toastPrOpened } from './prToast'

/** What it is doing, for the line under the branch. */
export type PrStep = 'message' | 'commit' | 'push' | 'details' | 'create'

/** What a try that failed had done. */
type Attempt = {
  /** Nothing was staged by hand: it staged every change itself. */
  all: boolean
  /** The message of the commit it made. */
  committed: string | null
}

/** The tries that failed, by target: they outlive the panel. */
const attempts = new Map<string, Attempt>()

/** The try to go on from: only while its failure still shows. */
export function failedAttempt(target: GitTarget): Attempt | undefined {
  const key = targetKey(target)
  return useApp.getState().gitOutput[key] ? attempts.get(key) : undefined
}

/** Another operation came after it: the next Create PR starts afresh. */
export const forgetAttempt = (target: GitTarget) => attempts.delete(targetKey(target))

const DRAFT = 'nexum.scm.draft'

/** Whether pull requests are created as drafts: what the form chose last. */
export const draftChosen = () => localStorage.getItem(DRAFT) === '1'

/** Keeps the form's choice. */
export const keepDraft = (draft: boolean) => localStorage.setItem(DRAFT, draft ? '1' : '0')

/** A text's title (its first line, without Markdown's #) and the rest. */
export function splitText(text: string): { title: string; body: string } {
  const [first, ...rest] = text.trim().split('\n')
  return { title: first.replace(/^#+\s*/, ''), body: rest.join('\n').trim() }
}

/** Tells it was opened, and puts it on top of the base's own pull request when there is one. */
export async function prOpened(target: GitTarget, url: string, parent: StackParent | null) {
  toastPrOpened(url)
  const number = Number(/\/(\d+)\/?$/.exec(url)?.[1])
  if (parent && number) {
    await api
      .scmStackAdd(target, parent.number, number)
      .catch((e: ApiError) => toast.error(i18n.t('stack.notAdded'), { description: errorText(e) }))
  }
}

/** What the click has to work with. */
type Click = {
  target: GitTarget
  st: GitStatus
  /** The commit box's text. */
  message: string
  setMessage: (text: string) => void
  /** The files left out. */
  left: Set<string>
  base: string
  /** The chat whose CLI writes the texts. */
  session: Session | undefined
  onStep: (step: PrStep) => void
}

/** Whether there is a text for the pull request; without one the form asks for it. */
export const hasText = (c: Pick<Click, 'target' | 'st' | 'session' | 'left'>) =>
  !!c.session ||
  c.st.files.some((f) => f.index || !c.left.has(f.path)) ||
  !!failedAttempt(c.target)?.committed

/** Runs the steps left; its URL. Throws what stopped it. */
export async function createPr(c: Click): Promise<string> {
  const { target, st, base, session, onStep } = c
  const key = targetKey(target)
  const before = failedAttempt(target)
  const staged = st.files.filter((f) => f.index)
  const attempt = { all: before?.all ?? staged.length === 0, committed: before?.committed ?? null }
  attempts.set(key, attempt)
  const refresh = () => useApp.getState().refreshGit(target)

  let pushes = !st.upstream || st.ahead > 0
  // On another try, files it had staged itself are taken as they are now (a hook's complaint
  // was fixed); one taken out since stays out.
  const from =
    staged.length === 0 ? st.files.filter((f) => !c.left.has(f.path)) : before?.all ? staged : []
  const paths = from.filter((f) => f.work).map((f) => f.path)
  if (attempt.committed === null && staged.length + paths.length > 0) {
    if (paths.length > 0) {
      onStep('commit')
      await api.scmPaths('stage', target, paths)
    }
    let message = c.message.trim()
    if (!message && session) {
      onStep('message')
      message = await api.gitWriteMessage(session.id, target.repo)
      // Kept for another try, and for whoever fixes what a hook found.
      c.setMessage(message)
    }
    onStep('commit')
    await api.scmCommit(target, message, false)
    attempt.committed = message
    c.setMessage('')
    pushes = true
    await refresh()
  }
  if (pushes) {
    onStep('push')
    await api.scmPush(target, 'plain')
    await refresh()
  }
  let text = attempt.committed ?? ''
  if (session) {
    onStep('details')
    text = await api.scmWritePr(session.id, base, target.repo)
  }
  onStep('create')
  const pr: NewPr = { ...splitText(text), base, draft: draftChosen() }
  const url = await api.scmPrCreate(target, pr)
  attempts.delete(key)
  await prOpened(target, url, await api.scmStackParent(target, base).catch(() => null))
  return url
}
