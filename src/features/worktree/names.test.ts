/** Tests for a new worktree's branch name: slugs, accents, emoji and the random fallback. */
import { beforeAll, expect, test } from 'vitest'
import creatures from './creatures.json'
import { completeEmoji, drawCreature, loadEmoji, searchEmoji, suggestedBranch } from './names'

beforeAll(loadEmoji)

test.each([
  ['Add rate limiting', 'nexum/add-rate-limiting'],
  ["Fix the user's PATH (v2.1)", 'nexum/fix-the-users-path-v2.1'],
  ['Añadir límite a la sesión', 'nexum/anadir-limite-a-la-sesion'],
  ['Straße & Łódź', 'nexum/strasse-lodz'],
  ['🚀 Launch page', 'nexum/rocket-launch-page'],
  ['👍🏽', 'nexum/thumbsup'],
  ['a..b/c.lock', 'nexum/a.b-c-lock']
])('%s becomes %s', (title, branch) => {
  expect(suggestedBranch(title)).toBe(branch)
})

test('a long title stops at 48 characters, not in a dash', () => {
  const slug = suggestedBranch('abcdefg '.repeat(12)).replace('nexum/', '')
  expect(slug.length).toBeLessThanOrEqual(48)
  expect(slug).not.toMatch(/-$/)
})

test('a title without usable letters gets a sea creature', () => {
  drawCreature(0)
  expect(suggestedBranch('修复登录')).toBe(`nexum/${creatures[0]}`)
  drawCreature(0.999)
  expect(suggestedBranch('')).toBe(`nexum/${creatures.at(-1)}`)
})

test('typing a shortcode suggests emoji, best match first', () => {
  expect(searchEmoji('rocke')[0]).toEqual({ emoji: '🚀', code: 'rocket' })
  expect(searchEmoji('no such thing')).toEqual([])
})

test('a finished shortcode turns into its emoji', () => {
  expect(completeEmoji(':rocket: go', 8)).toEqual({ value: '🚀 go', cursor: 2 })
  expect(completeEmoji(':nonsense:', 10)).toBeNull()
  expect(completeEmoji('10:30:', 6)).toBeNull()
})
