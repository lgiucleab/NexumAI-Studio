/** Tests for the paths a file drop types into a terminal. */
import { expect, test } from 'vitest'
import { absolutePath, quotePath } from './paths'

test('POSIX shells get single quotes, with a quote inside closed and escaped', () => {
  expect(quotePath('/Users/me/design notes.md', false)).toBe("'/Users/me/design notes.md'")
  expect(quotePath("/tmp/it's.png", false)).toBe(`'/tmp/it'\\''s.png'`)
})

test('Windows gets double quotes', () => {
  expect(quotePath('C:\\Users\\me\\a b.txt', true)).toBe('"C:\\Users\\me\\a b.txt"')
})

test("a project file's path joins its root with the root's own separator", () => {
  expect(absolutePath('/work/app', 'src/a.ts')).toBe('/work/app/src/a.ts')
  expect(absolutePath('/work/app/', 'src/a.ts')).toBe('/work/app/src/a.ts')
  expect(absolutePath('C:\\work\\app', 'src/a.ts')).toBe('C:\\work\\app\\src\\a.ts')
})
