/** Reading a ```chart block: what is drawn, and what stays code. */
import { expect, test } from 'vitest'
import { axis, parseChart } from './chart'

const good = {
  type: 'bar',
  title: 'Requests per minute',
  x: ['9:00', '9:01'],
  series: [{ name: 'Requests', data: [3, null] }]
}

test('a whole chart is read; a missing value is a gap', () => {
  expect(parseChart(JSON.stringify(good))).toEqual({ ...good, unit: '' })
})

test('anything else stays code', () => {
  for (const bad of [
    '{"type":"bar"',
    'null',
    { ...good, type: 'pie' },
    { ...good, series: [] },
    { ...good, series: [{ name: 'a', data: [1] }] },
    { ...good, series: [{ name: 'a', data: ['1', 2] }] },
    { ...good, series: Array.from({ length: 9 }, () => good.series[0]) },
    { ...good, x: Array.from({ length: 501 }, () => 'a') }
  ]) {
    expect(parseChart(typeof bad === 'string' ? bad : JSON.stringify(bad))).toBeNull()
  }
})

test('the axis has round steps, holds every value and always zero for bars', () => {
  expect(axis([3, 97], true)).toEqual([0, 20, 40, 60, 80, 100])
  expect(axis([-5, 12], true)).toEqual([-5, 0, 5, 10, 15])
  expect(axis([1000, 1010], false)[0]).toBe(1000)
  expect(axis([0, 0], true)).toEqual([0, 1])
  expect(axis([0.1, 0.3], true)).toEqual([0, 0.1, 0.2, 0.3])
})
