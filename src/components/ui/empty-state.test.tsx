/** Tests for the shared empty state: icon in a circle, title, one-line suggestion, optional action. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Inbox } from 'lucide-react'
import { expect, test, vi } from 'vitest'
import { EmptyState } from './empty-state'

test('shows the title as a heading, the hint, and a decorative icon', () => {
  render(<EmptyState icon={Inbox} title="Nothing here" description="Add something." />)
  expect(screen.getByRole('heading', { name: 'Nothing here' })).toBeInTheDocument()
  expect(screen.getByText('Add something.')).toBeInTheDocument()
  const circle = document.querySelector('[data-empty-icon]')
  expect(circle).toHaveAttribute('aria-hidden', 'true')
  expect(circle).toHaveClass('rounded-full', 'size-12')
})

test('the action button runs its callback', async () => {
  const run = vi.fn()
  render(<EmptyState icon={Inbox} title="Empty" action={{ label: 'Add', run }} />)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
  expect(run).toHaveBeenCalledOnce()
})
