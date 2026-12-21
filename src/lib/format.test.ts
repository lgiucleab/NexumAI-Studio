/** Sizes and ages as shown. */
import { expect, test } from 'vitest'
import '../i18n'
import { daysAgo, fileSize } from './format'

test('sizes use the largest fitting unit', () => {
  expect(fileSize(0)).toBe('0 byte')
  expect(fileSize(212_000_000)).toBe('212 MB')
  expect(fileSize(1_440_000_000)).toBe('1.4 GB')
})

test('ages count whole days', () => {
  expect(daysAgo(0, 0)).toBe('today')
  expect(daysAgo(0, 86_400_000 * 12 + 5)).toBe('12 days ago')
})
