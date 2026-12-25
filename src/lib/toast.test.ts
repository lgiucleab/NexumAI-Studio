/** Tests for error toasts: translated by code, the tool's own words only where they help. */
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'
import en from '../i18n/en.json'
import { errorText, toastError, toastLeftOut } from './toast'

/** The one toast on screen, as sonner holds it. */
const only = () => {
  const all = toast.getToasts()
  expect(all).toHaveLength(1)
  return all[0] as {
    id: string
    type: string
    title: string
    description?: string
    duration?: number
  }
}

test("a git failure shows git's own message under the translated title", () => {
  toastError({ code: 'git.failed', message: 'fatal: invalid reference: HEAD' })
  expect(only()).toMatchObject({
    id: 'git.failed',
    type: 'error',
    title: en.errors.git.failed,
    description: 'fatal: invalid reference: HEAD'
  })
})

test('other codes show only the translated title', () => {
  toastError({ code: 'cli.failed', message: 'exit status 1' })
  expect(only()).toMatchObject({ title: en.errors.cli.failed, description: undefined })
})

test('an unknown code falls back to the generic text', () => {
  toastError({ code: 'nope.never', message: 'x' })
  expect(only().title).toBe(en.errors.unknown)
})

test('paths a new worktree did not get are named, five at most', () => {
  toastLeftOut(['datasets', 'b', 'c', 'd', 'e', 'f', 'g'])
  expect(only()).toMatchObject({
    type: 'warning',
    title: en.hooks.leftOut.title,
    description: en.hooks.leftOut.body.replace('{{paths}}', 'datasets, b, c, d, e +2')
  })
})

test('errors leave after 8 seconds, and the same error replaces itself', () => {
  toastError({ code: 'cli.failed', message: '' })
  toastError({ code: 'cli.failed', message: '' })
  expect(only().duration).toBe(8000)
})

test('an error that can be tried again has a button for it', () => {
  const again = vi.fn()
  toastError({ code: 'cli.failed', message: '' }, again)
  const { action } = only() as unknown as { action: { label: string; onClick: () => void } }
  expect(action.label).toBe(en.part.retry)
  action.onClick()
  expect(again).toHaveBeenCalled()
})

test('a nested repository that was left alone is named', () => {
  expect(errorText({ code: 'git.nested_repo', message: 'lib, new/repo' })).toContain(
    'lib, new/repo'
  )
})
