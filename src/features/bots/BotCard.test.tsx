/** Tests for a bot's card: what its agent asks can be answered there. */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import '../../i18n'
import type { Account, BotRow } from '../../lib/api'
import { initialState, useApp } from '../../stores/app'
import { BotCard } from './BotCard'

const botsPause = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), botsPause }))

afterEach(cleanup)

const row: BotRow = {
  bot: {
    id: 'b1',
    setup: { name: 'Scout', projectId: 'p1', accountId: 'a1', permissionMode: null },
    username: 'scout_bot',
    owner: 'Ana',
    sessionId: 's1'
  },
  state: 'on'
}

test('a bot is switched off and on, and says how it stands', async () => {
  const { rerender } = render(<BotCard row={row} onEdit={() => {}} onRemove={() => {}} />)
  expect(screen.getByText(en.bots.state.on)).toBeTruthy()
  await userEvent.click(screen.getByRole('switch', { name: 'Scout' }))
  expect(botsPause).toHaveBeenLastCalledWith('b1', true)
  rerender(<BotCard row={{ ...row, state: 'paused' }} onEdit={() => {}} onRemove={() => {}} />)
  expect(screen.getByText(en.bots.state.paused)).toBeTruthy()
  await userEvent.click(screen.getByRole('switch', { name: 'Scout' }))
  expect(botsPause).toHaveBeenLastCalledWith('b1', false)
})

test('a question of its agent is answered on the card, and one that was is gone', async () => {
  const answer = vi.fn(async () => {})
  const asks = (id: string) => ({
    at: 1,
    event: {
      type: 'permission_request',
      id,
      tool: 'Bash',
      input: { command: `run ${id}` }
    } as const
  })
  useApp.setState({
    ...initialState,
    accounts: [{ id: 'a1', client: 'claude', name: 'Work' } as Account],
    events: {
      s1: [
        asks('one'),
        {
          at: 2,
          event: {
            type: 'permission_answered',
            id: 'one',
            decision: 'allow',
            automatic: false,
            answers: []
          }
        },
        asks('two')
      ]
    },
    answer
  })
  render(<BotCard row={row} onEdit={() => {}} onRemove={() => {}} />)
  expect(screen.getByText(en.bots.needsYou)).toBeTruthy()
  expect(screen.queryByText('run one')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: en.chat.permission.deny }))
  expect(answer).toHaveBeenCalledWith('s1', 'two', 'deny', undefined)
})
