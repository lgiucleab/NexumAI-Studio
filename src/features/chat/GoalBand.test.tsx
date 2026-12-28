/** Tests for the band of a chat that works towards a goal. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import * as api from '../../lib/api'
import { session } from '../panes/testing'
import { GoalBand } from './GoalBand'
import { noteGoal, pursues } from './goals'

const goal = {
  objective: 'All tests pass',
  status: 'active' as const,
  tokensUsed: 84000,
  timeUsedSeconds: 720
}
afterEach(() => noteGoal('s1', null))

test('a goal shows its time and tokens, and can be paused, gone on with and removed', async () => {
  const step = vi.spyOn(api, 'sessionsGoal').mockResolvedValue(undefined)
  noteGoal('s1', goal)
  const onSend = vi.fn()
  const { rerender } = render(
    <GoalBand session={session('s1', { status: 'running' })} onSend={onSend} />
  )
  expect(screen.getByText('All tests pass')).toBeInTheDocument()
  expect(screen.getByText('Working. 12 min, 84,000 tokens')).toBeInTheDocument()
  expect(pursues('s1')).toBe(true)
  await userEvent.click(screen.getByRole('button', { name: en.chat.goal.pause }))
  expect(step).toHaveBeenLastCalledWith('s1', 'pause')
  // Stopped: nothing works on it, and only a message starts the agent again.
  rerender(<GoalBand session={session('s1', { status: 'stopped' })} onSend={onSend} />)
  expect(screen.getByText(/^Paused/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: en.chat.goal.goOn }))
  expect(onSend).toHaveBeenCalledWith('/goal All tests pass')
  rerender(<GoalBand session={session('s1', { status: 'idle' })} onSend={onSend} />)
  await userEvent.click(screen.getByRole('button', { name: en.chat.goal.remove }))
  expect(step).toHaveBeenLastCalledWith('s1', 'clear')
  expect(screen.queryByText('All tests pass')).toBeNull()
})
