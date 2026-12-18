/** Tests for the toaster: bottom-right, three visible, named for screen readers. */
import { act, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { expect, test } from 'vitest'
import en from '../../i18n/en.json'
import { Toaster } from './sonner'

test('toasts sit bottom-right in a named region, three visible at once', async () => {
  render(<Toaster />)
  act(() => {
    for (const n of [1, 2, 3, 4]) {
      toast.success(`done ${n}`)
    }
  })
  const list = await screen.findByRole('list')
  expect(list).toHaveAttribute('data-x-position', 'right')
  expect(list).toHaveAttribute('data-y-position', 'bottom')
  expect(screen.getByRole('region', { name: new RegExp(en.ui.toast.notifications) })).toBeVisible()
  expect(list.querySelectorAll('[data-visible="true"]')).toHaveLength(3)
})
