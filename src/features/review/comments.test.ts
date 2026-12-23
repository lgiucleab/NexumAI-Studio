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
  addComment(target, 'a.rs', hunk, lines[2]!, 'Rename')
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
  addComment(target, 'a.rs', hunk, lines[1]!, 'Why?')
  const moved = { ...hunk, lines: [line('-', 9, null, '  old_call();')] }
  const diff: FileDiff = { path: 'a.rs', binary: false, untracked: false, hunks: [moved] }
  await followFile(target, 'a.rs', diff)
  expect(commentsOf(target)[0]).toMatchObject({ line: 9, gone: false })
  await followFile(target, 'a.rs', { ...diff, hunks: [] })
  expect(commentsOf(target)[0]).toMatchObject({ gone: true })
})

test('sending asks first, then marks them sent until one is changed', async () => {
  reviewText.mockResolvedValue('fn main() {\n  new_call();\n}\n')
  addComment(target, 'a.rs', hunk, lines[2]!, 'Rename')
  addComment(target, 'a.rs', hunk, lines[1]!, 'Why?')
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
  addComment(target, 'a.rs', hunk, lines[2]!, 'Rename')
  addComment({ projectId: 'q' }, 'b.rs', hunk, lines[2]!, 'Old')
  expect(Object.keys(savedComments())).toEqual(['p:p', 'p:q'])
  useApp.setState({ ready: 'ok', projects: [{ id: 'p', name: 'p', path: '/p', createdAt: 1 }] })
  editComment(target, commentsOf(target)[0]!.id, 'Rename it')
  expect(savedComments()).toEqual({ 'p:p': [expect.objectContaining({ text: 'Rename it' })] })
  discardComments(target)
  expect(savedComments()).toEqual({})
})
