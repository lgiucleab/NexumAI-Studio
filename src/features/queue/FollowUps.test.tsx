/** Tests for the follow-up queue above the composer. */
import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { FollowUp } from '../../lib/api'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { useFollowUps } = await import('../../stores/followUps')
const { session } = await import('../panes/testing')
const { FollowUpList } = await import('./FollowUps')

/** A waiting message. */
const item = (id: string) =>
  ({ id, sessionId: 's1', text: id, attachments: [], paused: true }) as unknown as FollowUp

test("a message that is being changed doesn't go out with the others", () => {
  useFollowUps.setState({ list: [item('a'), item('b')], editing: null })
  const draw = () => (
    <TooltipProvider>
      <FollowUpList session={session('s1')} />
    </TooltipProvider>
  )
  const { rerender } = render(draw())
  expect(screen.getByRole('button', { name: 'Send all' })).toBeEnabled()
  useFollowUps.setState({ editing: 'b' })
  rerender(draw())
  expect(screen.getByRole('button', { name: 'Send all' })).toBeDisabled()
})
