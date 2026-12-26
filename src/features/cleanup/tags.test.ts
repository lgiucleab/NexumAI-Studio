/** Which tag a worktree gets in "Clean up worktrees". */
import { expect, test } from 'vitest'
import type { Worktree } from '../../lib/api'
import { tagOf } from './tags'

const DAY = 86_400_000
const now = 100 * DAY
const w = (extra: Partial<Worktree>): Worktree => ({
  sessionId: 's',
  projectId: 'p',
  title: 't',
  activeAt: now,
  changes: 0,
  unpushed: 0,
  merged: false,
  untouched: false,
  inUse: false,
  rules: [],
  ...extra
})

test('changes come first, then merged, idle and unchanged', () => {
  const old = { activeAt: now - 40 * DAY }
  expect(tagOf(w({ ...old, changes: 1, merged: true }), 30, now)).toBe('changed')
  expect(tagOf(w({ ...old, merged: true }), 30, now)).toBe('merged')
  expect(tagOf(w({ ...old, untouched: true }), 30, now)).toBe('idle')
  expect(tagOf(w({ untouched: true }), 30, now)).toBe('clean')
  expect(tagOf(w({ unpushed: 2 }), 30, now)).toBeNull()
})
