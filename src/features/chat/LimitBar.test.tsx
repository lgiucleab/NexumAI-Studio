/** The bar of a chat stopped by a usage limit. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useLimits } from '../../stores/limits'
import { LimitBar } from './LimitBar'

const l = en.limit
const session = { id: 's', accountId: 'a', client: 'claude' } as Session
const show = () => render(<LimitBar session={session} />)

beforeEach(() => {
  localStorage.clear()
  useApp.setState({ accounts: [], status: {} })
  useLimits.setState({ waits: {}, switching: {} })
})

test('nothing without a limit', () => {
  expect(show().container).toBeEmptyDOMElement()
})

test('it says when the chat goes on, and turns that off and on', () => {
  useLimits.setState({ waits: { s: { resetsAt: Date.now() + 3_600_000, auto: true } } })
  show()
  expect(screen.getByRole('status')).toHaveTextContent(/Claude hit its usage limit\. Resets at/)
  expect(screen.getByRole('status')).toHaveTextContent(l.willContinue)
  expect(screen.queryByRole('button', { name: l.continueNow })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^Don't continue at/ }))
  expect(screen.getByRole('status')).toHaveTextContent(l.wontContinue)
  fireEvent.click(screen.getByRole('button', { name: l.continueAuto }))
  expect(useLimits.getState().waits.s.auto).toBe(true)
})

test('without a time, or a day after it, only the user goes on', () => {
  useLimits.setState({ waits: { s: { resetsAt: null, auto: true } } })
  const { rerender } = show()
  expect(screen.getByRole('button', { name: l.continueNow })).toBeInTheDocument()
  useLimits.setState({ waits: { s: { resetsAt: Date.now() - 25 * 3_600_000, auto: true } } })
  rerender(<LimitBar session={session} />)
  expect(screen.getByRole('button', { name: l.continueNow })).toBeInTheDocument()
  expect(screen.getByRole('status')).not.toHaveTextContent(l.willContinue)
})

test('moving to another account', () => {
  useLimits.setState({ switching: { s: true } })
  show()
  expect(screen.getByRole('status')).toHaveTextContent('Switching accounts automatically')
})
