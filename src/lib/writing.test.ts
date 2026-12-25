/** Tests for the "writing" messages between the computer and the phone: few of them, and none left on. */
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useWriting, writingSender } from './writing'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('what the box starts with is not writing', () => {
  const send = vi.fn()
  const typed = writingSender(send)
  typed('kept from before')
  typed('kept from before')
  expect(send).not.toHaveBeenCalled()
})

test('writing is told at once, then at most every 3 seconds', () => {
  const send = vi.fn()
  const typed = writingSender(send)
  typed('')
  typed('a')
  typed('ab')
  expect(send.mock.calls).toEqual([[true]])
  vi.advanceTimersByTime(3000)
  typed('abc')
  expect(send.mock.calls).toEqual([[true], [true]])
})

test('an emptied or sent box ends it once', () => {
  const send = vi.fn()
  const typed = writingSender(send)
  typed('')
  typed('a')
  typed('')
  typed('  ')
  expect(send.mock.calls).toEqual([[true], [false]])
})

test('the sign goes by itself 6 seconds after the last word of it', () => {
  const { result } = renderHook(() => useWriting())
  act(() => result.current[1](true))
  act(() => vi.advanceTimersByTime(4000))
  act(() => result.current[1](true))
  act(() => vi.advanceTimersByTime(4000))
  expect(result.current[0]).toBe(true)
  act(() => vi.advanceTimersByTime(2000))
  expect(result.current[0]).toBe(false)
})
