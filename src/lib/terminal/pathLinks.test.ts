/** Tests for the file paths found in a terminal's output. */
import { expect, test } from 'vitest'
import { pathsIn } from './pathLinks'

/** Each find as `path:line:column`. */
const found = (line: string, root = '/work/app') =>
  pathsIn(line, root).map((p) => [p.path, p.line, p.column])

test('a path with its line and column', () => {
  expect(found('  FAIL src/auth/login.test.ts:42:7 > signs in')).toEqual([
    ['src/auth/login.test.ts', 42, 7]
  ])
  expect(found('at run (src/a.ts:3)')).toEqual([['src/a.ts', 3, undefined]])
  expect(found('./README.md, src/b.rs.')).toEqual([
    ['README.md', undefined, undefined],
    ['src/b.rs', undefined, undefined]
  ])
})

test('a full path counts inside the folder only', () => {
  expect(found('/work/app/src/a.ts:9 /etc/hosts.conf /work/apples/a.ts')).toEqual([
    ['src/a.ts', 9, undefined]
  ])
})

test('an address, a version, a number and a way out of the folder are no files', () => {
  expect(found('https://a.dev/x.js v1.2.3 0.5 ../up/a.ts a/../../b.ts')).toEqual([])
})

test('says where on the line it stands', () => {
  const [p] = pathsIn('see src/a.ts:3 now', '/w')
  expect(['see src/a.ts:3 now'.slice(p.from, p.to)]).toEqual(['src/a.ts:3'])
})
