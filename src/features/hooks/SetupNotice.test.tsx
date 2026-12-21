/** The note above a chat whose first message waits for its worktree's setup. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import { useHooks } from '../../stores/hooks'
import { SetupNotice } from './SetupNotice'

const openSetup = vi.fn(async () => {})
const startAnyway = vi.fn(async () => {})
beforeEach(() => {
  useHooks.setState({ setup: {}, pending: {}, openSetup, startAnyway })
  openSetup.mockClear()
  startAnyway.mockClear()
})

test('nothing shows without a held message', () => {
  useHooks.setState({ setup: { s1: { state: 'running' } } })
  const { container } = render(<SetupNotice sessionId="s1" />)
  expect(container).toBeEmptyDOMElement()
})

test('while setup runs: waiting, with Open Setup', async () => {
  useHooks.setState({
    setup: { s1: { state: 'running' } },
    pending: { s1: [{ text: 'fix it', attachments: [] }] }
  })
  render(<SetupNotice sessionId="s1" />)
  expect(screen.getByRole('status')).toHaveTextContent(en.hooks.waiting)
  await userEvent.click(screen.getByRole('button', { name: en.hooks.openSetup }))
  expect(openSetup).toHaveBeenCalledWith('s1')
})

test('after a failure: the exit code, Open Setup and Start anyway', async () => {
  useHooks.setState({
    setup: { s1: { state: 'failed', code: 1 } },
    pending: { s1: [{ text: 'fix it', attachments: [] }] }
  })
  render(<SetupNotice sessionId="s1" />)
  expect(screen.getByRole('alert')).toHaveTextContent(en.hooks.failed.replace('{{code}}', '1'))
  await userEvent.click(screen.getByRole('button', { name: en.hooks.startAnyway }))
  expect(startAnyway).toHaveBeenCalledWith('s1')
})
