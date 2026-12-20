/** Tests for the Usage popover: rows worst first, a CLI's accounts, and picking one for new chats. */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, UsageSnapshot } from '../../lib/api'

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { loadBar, useBar } = await import('./prefs')
const { UsageArea } = await import('./UsageArea')

/** A reading with `five` and `week` percent used. */
const reading = (five: number, week: number | null = null) =>
  ({
    ts: Date.now() - 180_000,
    status: null,
    costUsd: null,
    usage: {
      five_hour_pct: five,
      five_hour_resets_at: new Date(Date.now() + 72 * 60_000).toISOString(),
      seven_day_pct: week,
      seven_day_resets_at: null
    }
  }) as UsageSnapshot

const accounts = [
  { id: 'c1', name: 'Work', client: 'claude' },
  { id: 'c2', name: 'Personal', client: 'claude' },
  { id: 'x1', name: 'Main', client: 'codex' }
] as Account[]

beforeEach(() => {
  localStorage.clear()
  useBar.setState(loadBar())
  useApp.setState({
    ...initialState,
    accounts,
    usage: { c1: reading(86, 31), c2: reading(8), x1: reading(42) }
  })
})

test("the popover lists CLIs worst first, and a CLI's accounts; picking one sets the composer's account", async () => {
  const setOptions = vi.fn(async () => {})
  useApp.setState({ setOptions })
  const user = userEvent.setup()
  render(<UsageArea />)
  await user.click(screen.getByRole('button', { name: en.statusBar.usage }))
  const rows = await screen.findAllByRole('menuitem', { name: /details and accounts/ })
  expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
    'Open Claude details and accounts',
    'Open Codex details and accounts'
  ])
  expect(within(rows[0]).getByText(/Resets in 1h 1[12]m/)).toBeInTheDocument()
  rows[0].focus()
  await user.keyboard('{ArrowRight}')
  const personal = await screen.findByRole('menuitem', { name: /Personal/ })
  expect(screen.getByRole('menuitem', { name: /Work/ })).toHaveAttribute('data-disabled')
  personal.focus()
  await user.keyboard('{Enter}')
  expect(setOptions).toHaveBeenCalledWith(null, { accountId: 'c2' })
})

test('Usage options switch the chips to Detailed and to Left', async () => {
  const user = userEvent.setup()
  render(<UsageArea />)
  await user.click(screen.getByRole('button', { name: en.statusBar.usage }))
  ;(await screen.findByRole('menuitem', { name: en.statusBar.options })).focus()
  await user.keyboard('{ArrowRight}')
  ;(await screen.findByRole('menuitemradio', { name: en.statusBar.detailed })).focus()
  await user.keyboard('{Enter}')
  screen.getByRole('menuitemradio', { name: en.statusBar.optLeft }).focus()
  await user.keyboard('{Enter}')
  expect(useBar.getState()).toMatchObject({ mode: 'detailed', show: 'left' })
  expect(screen.getByTitle('Claude 14% left')).toBeInTheDocument()
})
