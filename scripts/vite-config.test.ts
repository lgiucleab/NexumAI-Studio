/// <reference types="node" />
/**
 * Step 2.2 contract: CSS goes through lightningcss in dev and build, lowered
 * for the oldest webviews the app supports (browserslist in package.json).
 */
import { expect, test } from 'vitest'
import config from '../vite.config'

/** lightningcss encodes a browser version as major << 16 | minor << 8. */
const version = (major: number, minor = 0) => (major << 16) | (minor << 8)

test('Vite transforms and minifies CSS with lightningcss', () => {
  expect(config.css?.transformer).toBe('lightningcss')
  expect(config.build?.cssMinify).toBe('lightningcss')
})

test('CSS targets the oldest supported webviews (Safari 16, WebKitGTK 2.40, WebView2)', () => {
  const targets = config.css?.lightningcss?.targets
  expect(targets?.safari).toBe(version(16))
  expect(targets?.edge).toBeLessThanOrEqual(version(109))
})
