/** Tests for a changed picture: side by side, swipe and overlay. */
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import { Pictures } from './Pictures'

const reviewPicture = vi.fn()
vi.mock('../../lib/api', () => ({ reviewPicture: (...a: unknown[]) => reviewPicture(...a) }))

const words = en.review.picture

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  reviewPicture.mockImplementation(
    async (_t: unknown, _p: string, before: boolean) => new ArrayBuffer(before ? 2048 : 1024)
  )
})

test('both sides with their sizes, then swiped with the keyboard, then overlaid', async () => {
  render(<Pictures target={{ projectId: 'p' }} path="a.png" base="abc" />)
  expect(await screen.findByText(/Before · 2/)).toBeInTheDocument()
  expect(screen.getByText(/After · 1/)).toBeInTheDocument()
  expect(reviewPicture).toHaveBeenCalledWith({ projectId: 'p' }, 'a.png', true, 'abc')
  await userEvent.click(screen.getByRole('radio', { name: words.swipe }))
  const edge = screen.getByRole('slider')
  expect(edge).toHaveAttribute('aria-valuenow', '50')
  fireEvent.keyDown(edge, { key: 'ArrowRight' })
  expect(edge).toHaveAttribute('aria-valuenow', '55')
  await userEvent.click(screen.getByRole('radio', { name: words.overlay }))
  expect(screen.getByRole('slider')).toBeInTheDocument()
})

test('a new picture has one side and nothing to compare', async () => {
  reviewPicture.mockImplementation(
    async (_t: unknown, _p: string, before: boolean) => new ArrayBuffer(before ? 0 : 1024)
  )
  render(<Pictures target={{ projectId: 'p' }} path="a.png" />)
  expect(await screen.findByRole('img', { name: words.after })).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: words.before })).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
})
