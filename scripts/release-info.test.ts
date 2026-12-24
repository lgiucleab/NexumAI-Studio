/** Tests for what a release says about the background program. */
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { withBackground } from './release-info'

const proto = readFileSync('src-tauri/helper/src/proto.rs', 'utf8')

test('the feed says which background programs the app goes on with, and keeps the rest', () => {
  const feed = withBackground('{"version":"0.4.0","platforms":{"a":1}}', proto)
  expect(JSON.parse(feed)).toEqual({
    version: '0.4.0',
    platforms: { a: 1 },
    background: { version: expect.any(Number), oldest: expect.any(Number) }
  })
})

test('a file without the versions stops the release', () => {
  expect(() => withBackground('{}', 'pub const OTHER: u32 = 1;')).toThrow('VERSION')
})
