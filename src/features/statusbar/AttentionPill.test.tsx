/** Tests for the attention pill: shown only with update news, its row, and what its button does. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'

const openLink = vi.fn()
const none = { agents: 0, terminals: 0 }
let agents = 0
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  openLink: (u: string) => openLink(u),
  backgroundWork: async () => ({ all: { agents, terminals: 0 }, background: none, version: null })
}))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { useUpdates, initialUpdates } = await import('../updates/store')
const { AttentionPill } = await import('./AttentionPill')

const install = vi.fn(async () => {})
beforeEach(() => {
  useApp.setState(initialState)
  useUpdates.setState({ ...initialUpdates, install })
  install.mockClear()
  agents = 0
})

test('nothing shows without update news', () => {
  render(<AttentionPill />)
  expect(screen.queryByRole('button')).toBeNull()
})

test('a found update shows "Update ready", and Restart installs it when nothing runs', async () => {
  useUpdates.setState({ phase: 'found', update: { version: '0.4.0' } as never })
  const user = userEvent.setup()
  render(<AttentionPill />)
  await user.click(screen.getByRole('button', { name: en.statusBar.attention.updates }))
  expect(screen.getByText(en.statusBar.attention.ready)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: en.statusBar.attention.restart }))
  expect(install).toHaveBeenCalled()
})

test('with a chat running, Restart brings back the banner, which asks first', async () => {
  useUpdates.setState({ phase: 'found', update: { version: '0.4.0' } as never, hidden: true })
  agents = 1
  const user = userEvent.setup()
  render(<AttentionPill />)
  await user.click(screen.getByRole('button', { name: en.statusBar.attention.updates }))
  await user.click(screen.getByRole('button', { name: en.statusBar.attention.restart }))
  expect(install).not.toHaveBeenCalled()
  expect(useUpdates.getState().hidden).toBe(false)
})

test('a failed update offers the download page', async () => {
  useUpdates.setState({ phase: 'failed', update: { version: '0.4.0' } as never })
  const user = userEvent.setup()
  render(<AttentionPill />)
  await user.click(screen.getByRole('button', { name: en.statusBar.attention.needAttention }))
  await user.click(screen.getByRole('button', { name: en.updates.download }))
  expect(openLink).toHaveBeenCalledWith(expect.stringContaining('/releases/latest'))
})
