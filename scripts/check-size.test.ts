/** Tests for the page size check. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { firstLoad, tooBig } from './check-size'

test('the first load is every script the page asks for, compressed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'size-'))
  mkdirSync(join(dir, 'assets'))
  for (const name of ['a.js', 'b.js', 'later.js']) {
    writeFileSync(join(dir, 'assets', name), 'x'.repeat(100_000))
  }
  const page = (scripts: string) => writeFileSync(join(dir, 'index.html'), scripts)
  page('<script type="module" crossorigin src="/m/assets/a.js"></script>')
  const one = firstLoad(dir, '/m/')
  expect(one).toBeGreaterThan(0)
  expect(one).toBeLessThan(1000)
  page(
    '<script src="/assets/a.js"></script><link rel="modulepreload" crossorigin href="/assets/b.js">'
  )
  expect(firstLoad(dir, '/')).toBe(one * 2)
})

test('up to 5% over the limit passes; more names the page', () => {
  expect(tooBig('dist', 105, 100)).toBeNull()
  expect(tooBig('dist', 106, 100)).toContain('dist')
})
