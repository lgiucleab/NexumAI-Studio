/// <reference types="node" />
/**
 * Step 2.22: the macOS dev bundle has the five helper apps CEF looks for, and
 * only the helpers stay out of the Dock.
 */
import { expect, test } from 'vitest'
import { helperNames, infoPlist } from './cef-dev'

test('the bundle names one helper app per CEF process kind after the executable', () => {
  expect(helperNames('nexum')).toEqual([
    'nexum Helper',
    'nexum Helper (Alerts)',
    'nexum Helper (GPU)',
    'nexum Helper (Plugin)',
    'nexum Helper (Renderer)'
  ])
})

test('helper bundles are background apps and the main app is not', () => {
  expect(infoPlist('nexum Helper', 'id.helper', true)).toContain(
    '<key>LSUIElement</key><string>1</string>'
  )
  expect(infoPlist('nexum', 'id', false)).not.toContain('LSUIElement')
  expect(infoPlist('nexum', 'id', false)).toContain(
    '<key>CFBundleExecutable</key><string>nexum</string>'
  )
})
