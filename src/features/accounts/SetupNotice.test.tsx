/** Tests for the sidebar's "Set up this device" notice (spec 3.8: non-blocking, dismissible). */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, ClientCheck } from '../../lib/api'

await import('../../i18n')
const { SetupNotice } = await import('./SetupNotice')
const { useSetup } = await import('../../stores/setup')
const { useApp } = await import('../../stores/app')

const acct = (id: string): Account => ({
  id,
  client: 'codex',
  name: id,
  color: '#000',
  configDir: null,
  icon: null,
  createdAt: 1
})
const missing: ClientCheck = { installed: false, method: null, node: 'ok', commands: [] }
const row = (id: string) => ({
  account: acct(id),
  check: missing,
  status: null,
  state: 'steps' as const
})
const show = vi.fn()
const load = vi.fn(async () => {})

beforeEach(() => {
  localStorage.clear()
  show.mockClear()
  load.mockClear()
  useApp.setState({ projects: [{ id: 'p', name: 'demo', path: '/demo', createdAt: 1 }] })
  useSetup.setState({ rows: [row('a'), row('b')], dismissed: false, show, load })
})

test('says how many accounts need something; Set up opens This device', () => {
  render(<SetupNotice />)
  expect(screen.getByText('2 accounts need their CLI installed or a sign-in here.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Set up' }))
  expect(show).toHaveBeenCalled()
})

test('Dismiss hides it for good on this device', () => {
  const { container } = render(<SetupNotice />)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(localStorage.getItem('nexum.setupDevice.off')).toBe('1')
  expect(container).toBeEmptyDOMElement()
})

test('checks again when the window gets focus back, and shows nothing when all is set', () => {
  render(<SetupNotice />)
  window.dispatchEvent(new Event('focus'))
  expect(load).toHaveBeenCalled()
  act(() => useSetup.setState({ rows: [] }))
  expect(screen.queryByText('Set up this device')).toBeNull()
})

test('stays out of the first run, whose screens ask for the same', () => {
  useApp.setState({ projects: [] })
  const { container } = render(<SetupNotice />)
  expect(container).toBeEmptyDOMElement()
})
