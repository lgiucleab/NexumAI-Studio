/**
 * The review comments, per folder: each follows its line through edits (see `anchor.ts`), can be
 * changed and resolved, and goes to an agent with the others. In memory only, like a draft.
 */
import { create } from 'zustand'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import type { DiffLine, FileDiff, GitTarget, Hunk } from '../../lib/api'
import { targetKey } from '../../stores/app'
import { askToSend } from '../send/send'
import { anchorAt, locate, type Anchor } from './anchor'
import { commentsPrompt } from './prompt'

/** A comment on one line of a changed file. */
export type ReviewComment = Anchor & {
  id: string
  path: string
  /** The side its line is on: a removed line is on the old one. */
  side: 'old' | 'new'
  text: string
  /** Its line is not in the file any more. */
  gone?: boolean
  /** An agent got it. */
  sent?: boolean
}

/** No comments: always the same array, so nothing redraws. */
const NONE: ReviewComment[] = []

/** Every folder's comments, by `targetKey`. */
export const useComments = create<{ all: Record<string, ReviewComment[]> }>()(() => ({ all: {} }))

/** One folder's comments. */
export const commentsOf = (target: GitTarget): ReviewComment[] =>
  useComments.getState().all[targetKey(target)] ?? NONE

/** The same, for a component. */
export const useCommentsOf = (target: GitTarget): ReviewComment[] =>
  useComments((s) => s.all[targetKey(target)] ?? NONE)

/** Replaces one folder's comments. */
function put(target: GitTarget, change: (list: ReviewComment[]) => ReviewComment[]): void {
  useComments.setState((s) => ({
    all: { ...s.all, [targetKey(target)]: change(s.all[targetKey(target)] ?? NONE) }
  }))
}

/** The number a line goes by: the new one, or the old one of a removed line. */
export const lineNo = (l: DiffLine) => l.new ?? l.old ?? 0

/** The side a line is on. */
const sideOf = (l: DiffLine) => (l.kind === '-' ? 'old' : 'new')

/** Adds a comment on `line` of `hunk`. */
export function addComment(
  target: GitTarget,
  path: string,
  hunk: Hunk,
  line: DiffLine,
  text: string
): void {
  const side = sideOf(line)
  const same = hunk.lines.filter((l) => (side === 'old' ? l.old : l.new) !== null)
  const at = same.indexOf(line)
  const comment: ReviewComment = {
    id: crypto.randomUUID(),
    path,
    side,
    line: lineNo(line),
    code: line.text,
    around: [same[at - 1]?.text ?? null, same[at + 1]?.text ?? null],
    text
  }
  put(target, (list) => [...list, comment])
}

/** Changes a comment's text; an agent that got the old one hasn't seen this one. */
export function editComment(target: GitTarget, id: string, text: string): void {
  put(target, (list) => list.map((c) => (c.id === id ? { ...c, text, sent: false } : c)))
}

/** Takes a comment away. */
export function resolveComment(target: GitTarget, id: string): void {
  put(target, (list) => list.filter((c) => c.id !== id))
}

/** Takes them all away. */
export function discardComments(target: GitTarget): void {
  put(target, () => NONE)
}

/** Whether `comment` is on `line`. */
export const isOn = (comment: ReviewComment, line: DiffLine) =>
  comment.side === sideOf(line) && comment.line === lineNo(line) && comment.code === line.text

/** `c` where its line is in `lines` now. */
function moved(c: ReviewComment, lines: string[]): ReviewComment {
  const line = locate(lines, c)
  if (line === null) {
    return { ...c, gone: true }
  }
  return { ...c, ...anchorAt(lines, line), gone: false }
}

/** A removed line's comment, found in the diff's removed lines: only the nearest same one. */
function movedOld(c: ReviewComment, diff: FileDiff): ReviewComment {
  const [nearest] = diff.hunks
    .flatMap((h) => h.lines)
    .filter((l) => l.kind === '-' && l.text === c.code)
    .toSorted((a, b) => Math.abs(lineNo(a) - c.line) - Math.abs(lineNo(b) - c.line))
  return nearest ? { ...c, line: lineNo(nearest), gone: false } : { ...c, gone: true }
}

/**
 * Moves one file's comments to where their lines are now. Those on removed lines need the
 * uncommitted `diff`; without it they stay as they are.
 */
export async function followFile(target: GitTarget, path: string, diff?: FileDiff): Promise<void> {
  const mine = commentsOf(target).filter((c) => c.path === path)
  if (mine.length === 0) {
    return
  }
  let lines: string[] | undefined
  if (mine.some((c) => c.side === 'new')) {
    try {
      lines = (await api.reviewText(target, path, false))?.split('\n') ?? []
    } catch {
      // Not readable just now: they stay where they were.
    }
  }
  put(target, (list) =>
    list.map((c) => {
      if (c.path !== path) {
        return c
      }
      if (c.side === 'old') {
        return diff ? movedOld(c, diff) : c
      }
      return lines ? moved(c, lines) : c
    })
  )
}

/** The unsent comments, each where its line is now. */
async function toSend(target: GitTarget): Promise<ReviewComment[]> {
  const paths = new Set(commentsOf(target).map((c) => c.path))
  await Promise.all([...paths].map((path) => followFile(target, path)))
  return commentsOf(target).filter((c) => !c.sent)
}

/** The unsent comments as one prompt. */
export async function promptOf(target: GitTarget): Promise<string> {
  return commentsPrompt(await toSend(target), i18n.t)
}

/** Shows the prompt with every unsent comment and sends it to the agent the user picks. */
export async function sendComments(target: GitTarget): Promise<void> {
  const comments = await toSend(target)
  const ids = new Set(comments.map((c) => c.id))
  askToSend({
    title: i18n.t('review.sendTitle'),
    hint: i18n.t('review.sendHint'),
    text: commentsPrompt(comments, i18n.t),
    target,
    onSent: () => put(target, (list) => list.map((c) => (ids.has(c.id) ? { ...c, sent: true } : c)))
  })
}
