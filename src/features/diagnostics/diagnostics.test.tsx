/** Diagnostics: what a problem is called, what a report holds, and the question after a crash. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import '../../i18n'
import * as api from '../../lib/api'
import { useHosts } from '../../stores/hosts'
import { useSetup } from '../../stores/setup'
import { CrashQuestion } from './CrashQuestion'
import { problemText, report } from './report'

vi.mock('../../lib/api', async (load) => ({
  ...(await load<typeof api>()),
  crashTake: vi.fn(),
  diagnostics: vi.fn(async () => ({ system: 'NexumAI Studio 1.0.0 · macos 27.3', problems: [] })),
  openLink: vi.fn(async () => {})
}))
const crashTake = vi.mocked(api.crashTake)
const openLink = vi.mocked(api.openLink)

beforeEach(() => {
  localStorage.clear()
  crashTake.mockReset().mockResolvedValue(null)
  openLink.mockClear()
  const host = { id: '00ff0000-0000-4000-8000-000000000001', name: 'devbox' }
  useHosts.setState({ list: [{ host }] as api.HostRow[] })
  useSetup.setState({
    agents: {
      claude: { client: 'claude', binary: 'claude', installed: true, version: '5.0.12' },
      codex: { client: 'codex', binary: 'codex', installed: false, version: null }
    } as never
  })
})

test('a line of the log becomes a sentence', () => {
  expect(problemText('claude ended 1')).toBe('Claude ended with code 1')
  expect(problemText('claude ended')).toBe('Claude stopped by surprise')
  expect(problemText('claude update failed')).toBe("Claude couldn't be updated")
  expect(problemText('ssh lost 255')).toBe('The connection to devbox was lost')
  expect(problemText('ssh lost 7')).toBe(en.diagnostics.lostOther)
  expect(problemText('phone relay lost')).toBe(en.diagnostics.phone)
  expect(problemText('crash src/a.rs:1 x')).toBe(en.diagnostics.crash)
  expect(problemText('sync sync.network')).toBe(en.errors.sync.network)
  expect(problemText('browser cookies_late')).toBe('browser cookies_late')
})

test('a report names no computer', () => {
  const text = report({
    system: 'NexumAI Studio 1.0.0',
    problems: ['2026-12-26T18:02:00Z ssh lost 255']
  })
  expect(text).toBe('NexumAI Studio 1.0.0\nclaude 5.0.12\n2026-12-26T18:02:00Z ssh lost 255')
})

test('no question without a crash', async () => {
  render(<CrashQuestion />)
  await waitFor(() => expect(crashTake).toHaveBeenCalled())
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('after a crash the report shows, and opens only on a click', async () => {
  crashTake.mockResolvedValue('src/sessions/service.rs:1830 no such chat')
  render(<CrashQuestion />)
  expect(await screen.findByText(/Closed at: src\/sessions\/service\.rs:1830/)).toBeInTheDocument()
  expect(openLink).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.diagnostics.open }))
  const url = new URL(openLink.mock.calls[0]![0])
  expect(url.pathname).toMatch(/\/issues\/new$/)
  expect(url.searchParams.get('body')).toContain(
    'NexumAI Studio 1.0.0 · macos 27.3\nClosed at: src/sessions/service.rs:1830\nMessage: no such chat'
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

test('"Don\'t ask again" is kept', async () => {
  crashTake.mockResolvedValue('src/a.rs:1 ')
  const { unmount } = render(<CrashQuestion />)
  fireEvent.click(await screen.findByRole('button', { name: en.diagnostics.never }))
  unmount()
  crashTake.mockClear()
  render(<CrashQuestion />)
  expect(crashTake).not.toHaveBeenCalled()
})
