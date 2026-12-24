/** Tests for a crash held in its own part of the window. */
import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, expect, test, vi } from 'vitest'
import '../i18n'
import en from '../i18n/en.json'
import { Part } from './Part'

let broken = true
/** A part that crashes while `broken`. */
function Bomb() {
  if (broken) {
    throw new Error('boom')
  }
  return <p>fine</p>
}

beforeEach(() => {
  broken = true
  // React reports every caught crash; the noise is expected here.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

test('a crash stays in its part, and Try again shows the part once it works', () => {
  render(
    <>
      <p>beside</p>
      <Part>
        <Bomb />
      </Part>
    </>
  )
  expect(screen.getByRole('alert')).toHaveTextContent(en.part.title)
  expect(screen.getByText('beside')).toBeVisible()
  broken = false
  fireEvent.click(screen.getByRole('button', { name: en.part.retry }))
  expect(screen.getByText('fine')).toBeVisible()
})

test('Copy details copies the error, for a bug report', () => {
  const write = vi.fn(async (_text: string) => {})
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } })
  render(
    <Part>
      <Bomb />
    </Part>
  )
  fireEvent.click(screen.getByRole('button', { name: en.part.copy }))
  expect(write.mock.calls[0][0]).toContain('boom')
  vi.unstubAllGlobals()
})

test('a quiet part (an overlay) leaves the screen with a message instead of a box', () => {
  render(
    <Part quiet>
      <Bomb />
    </Part>
  )
  expect(screen.queryByRole('alert')).toBeNull()
  expect(toast.getToasts()).toHaveLength(1)
})

test('after a crash, showing something else tries again by itself; without one nothing is rebuilt', () => {
  const { rerender } = render(
    <Part of="a">
      <Bomb />
    </Part>
  )
  broken = false
  rerender(
    <Part of="b">
      <Bomb />
    </Part>
  )
  const shown = screen.getByText('fine')
  rerender(
    <Part of="c">
      <Bomb />
    </Part>
  )
  expect(screen.getByText('fine')).toBe(shown)
})
