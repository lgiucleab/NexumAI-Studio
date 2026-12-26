/** Tests for the review comments: following the code, resolving, and what is sent. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { DiffLine, FileDiff, Hunk } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useSend } from '../send/send'
import {
  addComment,
  commentsOf,
  discardComments,
  editComment,
  followFile,
  linesBetween,
  resolveComment,
  savedComments,
  sendComments,
  useComments
} from './comments'

const reviewText = vi.hoisted(() => vi.fn())
vi.mock('../../lib/api', async (original) => ({ ...(await original<object>()), reviewText }))

const target = { projectId: 'p' }
const line = (kind: string, old: number | null, now: number | null, text: string): DiffLine => ({
  kind,
  old,
  new: now,
  text
})
const lines = [
  line(' ', 1, 1, 'fn main() {'),
  line('-', 2, null, '  old_call();'),
  line('+', null, 2, '  new_call();'),
  line(' ', 3, 3, '}')
]
const hunk: Hunk = { header: '@@', kept: false, patch: '', lines }

beforeEach(() => {
  localStorage.clear()
  useComments.setState({ all: {} })
  useSend.setState({ request: null })
})

test('a comment moves with its line and says when it is gone', async () => {
  addComment(target, 'a.rs', hunk, [lines[2]!], 'Rename')
  expect(commentsOf(target)[0]).toMatchObject({ around: ['fn main() {', '}'], side: 'new' })
  reviewText.mockResolvedValue('// one\n// two\nfn main() {\n  new_call(1);\n}\n')
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ line: 4, code: '  new_call(1);', gone: false })
  reviewText.mockResolvedValue(null)
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ gone: true })
  // Put back, it finds its line again.
  reviewText.mockResolvedValue('fn main() {\n  new_call(1);\n}\n')
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ line: 2, gone: false })
})

test('a comment on a removed line follows the diff', async () => {
  addComment(target, 'a.rs', hunk, [lines[1]!], 'Why?')
  const moved = { ...hunk, lines: [line('-', 9, null, '  old_call();')] }
  const diff: FileDiff = { path: 'a.rs', binary: false, untracked: false, hunks: [moved] }
  await followFile(target, 'a.rs', diff)
  expect(commentsOf(target)[0]).toMatchObject({ line: 9, gone: false })
  await followFile(target, 'a.rs', { ...diff, hunks: [] })
  expect(commentsOf(target)[0]).toMatchObject({ gone: true })
})

test('sending asks first, then marks them sent until one is changed', async () => {
  reviewText.mockResolvedValue('fn main() {\n  new_call();\n}\n')
  addComment(target, 'a.rs', hunk, [lines[2]!], 'Rename')
  addComment(target, 'a.rs', hunk, [lines[1]!], 'Why?')
  await sendComments(target)
  const { request } = useSend.getState()
  expect(request?.text).toContain('a.rs:2')
  expect(request?.text).toContain('Rename')
  // The removed line's number means nothing in the file as it is.
  expect(request?.text).not.toContain('a.rs:2\n  `old_call();`')
  expect(commentsOf(target).some((c) => c.sent)).toBe(false)
  request?.onSent?.()
  expect(commentsOf(target).every((c) => c.sent)).toBe(true)
  const [first] = commentsOf(target)
  editComment(target, first!.id, 'Rename it to run')
  await sendComments(target)
  expect(useSend.getState().request?.text).not.toContain('Why?')
  resolveComment(target, first!.id)
  expect(commentsOf(target)).toHaveLength(1)
})

test('comments are there after a restart, but not those of a folder that is gone', () => {
  addComment(target, 'a.rs', hunk, [lines[2]!], 'Rename')
  addComment({ projectId: 'q' }, 'b.rs', hunk, [lines[2]!], 'Old')
  expect(Object.keys(savedComments())).toEqual(['p:p', 'p:q'])
  useApp.setState({ ready: 'ok', projects: [{ id: 'p', name: 'p', path: '/p', createdAt: 1 }] })
  editComment(target, commentsOf(target)[0]!.id, 'Rename it')
  expect(savedComments()).toEqual({ 'p:p': [expect.objectContaining({ text: 'Rename it' })] })
  discardComments(target)
  expect(savedComments()).toEqual({})
})

/** New lines 1 to 5 of a file. */
const FILE = ['if (!user) {', '  throw new Error("no user")', '}', 'login(user)', 'done()']
const added = FILE.map((text, i) => line('+', null, i + 1, text))
const block: Hunk = { header: '@@', kept: false, patch: '', lines: added }

test('a comment on several lines moves with them, and grows with a line put in between', async () => {
  addComment(target, 'a.rs', block, added.slice(0, 3), 'Return a 401')
  expect(commentsOf(target)[0]).toMatchObject({ from: 1, line: 3, code: '}' })
  reviewText.mockResolvedValue(['// one', ...FILE].join('\n'))
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ from: 2, line: 4, gone: false })
  reviewText.mockResolvedValue(['// one', FILE[0], '  log()', ...FILE.slice(1)].join('\n'))
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ from: 2, line: 5 })
  expect(commentsOf(target)[0]!.lines).toEqual([FILE[0], '  log()', FILE[1], FILE[2]])
})

test('it stays on those of its lines that are left, and is gone with the last', async () => {
  addComment(target, 'a.rs', block, added.slice(0, 4), 'Return a 401')
  // The same bracket much further down is another one.
  const far = Array.from({ length: 60 }, (_, i) => `row(${i})`)
  reviewText.mockResolvedValue([FILE[1], 'login(user)', ...far, FILE[0], 'x()'].join('\n'))
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ from: 1, line: 2, code: 'login(user)' })
  reviewText.mockResolvedValue([FILE[1], ...far].join('\n'))
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ line: 1, code: FILE[1], gone: false })
  expect(commentsOf(target)[0]!.from).toBeUndefined()
  reviewText.mockResolvedValue('')
  await followFile(target, 'a.rs')
  expect(commentsOf(target)[0]).toMatchObject({ gone: true })
})

test('one on several removed lines follows the diff too', async () => {
  const old = FILE.map((text, i) => line('-', i + 1, null, text))
  addComment(target, 'a.rs', { ...block, lines: old }, old.slice(0, 3), 'Why?')
  const now = FILE.slice(1).map((text, i) => line('-', i + 10, null, text))
  const diff: FileDiff = { path: 'a.rs', binary: false, untracked: false, hunks: [] }
  await followFile(target, 'a.rs', { ...diff, hunks: [{ ...block, lines: now }] })
  expect(commentsOf(target)[0]).toMatchObject({ from: 10, line: 11, side: 'old' })
})

test('the agent gets the lines of a comment, moved to the edge', async () => {
  reviewText.mockResolvedValue(['{', ...FILE.map((l) => `  ${l}`)].join('\n'))
  const inner = FILE.map((text, i) => line('+', null, i + 2, `  ${text}`))
  addComment(target, 'src/login.ts', { ...block, lines: inner }, inner.slice(0, 3), 'Return a 401')
  await sendComments(target)
  expect(useSend.getState().request?.text).toContain(
    '- src/login.ts:2-4\n  if (!user) {\n    throw new Error("no user")\n  }\n  Return a 401'
  )
})

test('a range is on one side and in one piece', () => {
  const mixed = [
    line(' ', 1, 1, 'a'),
    line('-', 2, null, 'b'),
    line('-', 3, null, 'c'),
    line('+', null, 2, 'B'),
    line(' ', 4, 3, 'd'),
    line('-', 5, null, 'e')
  ]
  const between = (from: number, to: number) =>
    linesBetween(mixed, mixed[from]!, mixed[to]!).map((l) => l.text)
  expect(between(0, 4)).toEqual(['a', 'B', 'd'])
  expect(between(4, 0)).toEqual(['a', 'B', 'd'])
  // Started on a removed line, it ends where they do.
  expect(between(1, 5)).toEqual(['b', 'c'])
  expect(between(5, 1)).toEqual(['e'])
  expect(between(3, 3)).toEqual(['B'])
})
