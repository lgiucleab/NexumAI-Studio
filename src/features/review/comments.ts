/**
 * The review comments, per folder: each follows its line through edits (see `anchor.ts`), can be
 * changed and resolved, and goes to an agent with the others. Kept on this device until then.
 */
import { create } from 'zustand'
import i18n from '../../i18n'
import * as api from '../../lib/api'
import type { DiffLine, FileDiff, GitTarget, Hunk } from '../../lib/api'
import { targetKey, useApp } from '../../stores/app'
import { askToSend } from '../send/send'
import { anchorAt, locateRange, type Anchor } from './anchor'
import { commentsPrompt } from './prompt'

/** A comment on a line of a changed file, or on several: it sits on the last one. */
export type ReviewComment = Anchor & {
  id: string
  path: string
  /** The first of several lines, and their code; both missing for one line. */
  from?: number
  lines?: string[]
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

const KEY = 'nexum.reviewComments'

/** The comments as they are saved, by `targetKey`. */
export function savedComments(): Record<string, ReviewComment[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, ReviewComment[]>
  } catch {
    return {}
  }
}

/** Every folder's comments, by `targetKey`. */
export const useComments = create<{ all: Record<string, ReviewComment[]> }>()(() => ({
  all: savedComments()
}))

/** Whether the chat or project a key names is still there; all are until they were read. */
function exists(key: string): boolean {
  const { ready, projects, sessions } = useApp.getState()
  const id = key.split(':')[1]
  return (
    ready !== 'ok' ||
    projects.some((p) => p.id === id) ||
    Object.values(sessions).some((list) => list.some((s) => s.id === id))
  )
}

/** One folder's comments. */
export const commentsOf = (target: GitTarget): ReviewComment[] =>
  useComments.getState().all[targetKey(target)] ?? NONE

/** The same, for a component. */
export const useCommentsOf = (target: GitTarget): ReviewComment[] =>
  useComments((s) => s.all[targetKey(target)] ?? NONE)

/** Replaces one folder's comments. */
function put(target: GitTarget, change: (list: ReviewComment[]) => ReviewComment[]): void {
  const key = targetKey(target)
  const next = change(useComments.getState().all[key] ?? NONE)
  useComments.setState((s) => ({ all: { ...s.all, [key]: next } }))
  // Another window may have saved some for its own folder meanwhile.
  const kept = Object.entries({ ...savedComments(), [key]: next })
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify(Object.fromEntries(kept.filter(([k, list]) => list.length > 0 && exists(k))))
    )
  } catch {
    // No room left: they last as long as the window.
  }
}

/** The number a line goes by: the new one, or the old one of a removed line. */
export const lineNo = (l: DiffLine) => l.new ?? l.old ?? 0

/** The side a line is on. */
const sideOf = (l: DiffLine) => (l.kind === '-' ? 'old' : 'new')

/**
 * The lines of a hunk from `a` to `b`, whichever comes first, on the side of `a`. Removed lines
 * end where the next line that is still there begins.
 */
export function linesBetween(all: DiffLine[], a: DiffLine, b: DiffLine): DiffLine[] {
  const [start, end] = [all.indexOf(a), all.indexOf(b)]
  if (a.kind !== '-') {
    return all.slice(Math.min(start, end), Math.max(start, end) + 1).filter((l) => l.kind !== '-')
  }
  const step = end < start ? -1 : 1
  let last = start
  while (last !== end && all[last + step]?.kind === '-') {
    last += step
  }
  return all.slice(Math.min(start, last), Math.max(start, last) + 1)
}

/** What a comment on several lines has besides its last one. */
const range = (from: number, lines: string[]) =>
  lines.length > 1 ? { from, lines } : { from: undefined, lines: undefined }

/** Adds a comment on `on`, lines of `hunk` that follow each other on one side. */
export function addComment(
  target: GitTarget,
  path: string,
  hunk: Hunk,
  on: DiffLine[],
  text: string
): void {
  const line = on.at(-1)
  if (!line) {
    return
  }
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
    ...range(
      lineNo(on[0]!),
      on.map((l) => l.text)
    ),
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

/** The code of every line `c` is on. */
export const codeOf = (c: ReviewComment): string[] => c.lines ?? [c.code]

/** Every line `c` is on, each with what it remembers. */
const anchorsOf = (c: ReviewComment): Anchor[] =>
  codeOf(c).map((code, i, all) =>
    i === all.length - 1
      ? c
      : { line: (c.from ?? c.line) + i, code, around: [all[i - 1] ?? null, all[i + 1] ?? null] }
  )

/** `c` where its lines are in `lines` now. */
function moved(c: ReviewComment, lines: string[]): ReviewComment {
  const found = locateRange(lines, anchorsOf(c))
  if (!found) {
    return { ...c, gone: true }
  }
  const [from, to] = found
  return { ...c, ...anchorAt(lines, to), ...range(from, lines.slice(from - 1, to)), gone: false }
}

/** A removed line's comment, found in the diff's removed lines: only the nearest same ones. */
function movedOld(c: ReviewComment, diff: FileDiff): ReviewComment {
  const removed = diff.hunks.flatMap((h) => h.lines).filter((l) => l.kind === '-')
  const code = codeOf(c)
  // From the last line back: it goes on with those that are left.
  for (let end = code.length; end > 0; end--) {
    const was = c.line - (code.length - end)
    const [last] = removed
      .filter((l) => l.text === code[end - 1])
      .toSorted((a, b) => Math.abs(lineNo(a) - was) - Math.abs(lineNo(b) - was))
    if (last) {
      const to = lineNo(last)
      let n = 1
      while (n < end && removed.some((l) => l.old === to - n && l.text === code[end - 1 - n])) {
        n++
      }
      const left = range(to - n + 1, code.slice(end - n, end))
      return { ...c, line: to, code: last.text, ...left, gone: false }
    }
  }
  return { ...c, gone: true }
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
