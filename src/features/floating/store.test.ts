/** Tests for the floating terminal's tabs. */
import { beforeEach, expect, test, vi } from 'vitest'
import { terminals } from '../terminals/registry'
import { floatingKey, useFloating } from './store'

vi.mock('../terminals/registry', () => ({
  terminals: { start: vi.fn(async () => {}), kill: vi.fn(async () => {}) }
}))

beforeEach(() => {
  vi.clearAllMocks()
  useFloating.setState({ open: false, tabs: [], active: null })
})
const s = () => useFloating.getState()

test('the first opening starts a terminal; hiding and showing it again keeps it', () => {
  s().toggle()
  expect(s()).toMatchObject({ open: true, tabs: [{ n: 1 }] })
  expect(terminals.start).toHaveBeenCalledTimes(1)
  s().toggle()
  s().toggle()
  expect(s().open).toBe(true)
  expect(terminals.start).toHaveBeenCalledTimes(1)
  expect(terminals.kill).not.toHaveBeenCalled()
})

test('closing a tab ends its program and shows its neighbour; the last one hides the panel', () => {
  s().toggle()
  s().add()
  const [one, two] = s().tabs
  expect(s().active).toBe(two.id)
  s().close(two.id)
  expect(terminals.kill).toHaveBeenCalledWith(floatingKey(two.id))
  expect(s()).toMatchObject({ open: true, active: one.id })
  // A free number is used again.
  s().add()
  expect(s().tabs[1].n).toBe(2)
  s().close(s().tabs[1].id)
  s().close(one.id)
  expect(s()).toMatchObject({ open: false, tabs: [], active: null })
})
