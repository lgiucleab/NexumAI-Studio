/** Tests for the "pull request opened" toast (spec 2.5). */
import { toast } from 'sonner'
import { expect, test, vi } from 'vitest'

const openLink = vi.fn(async (_url: string) => {})
vi.mock('../../lib/api', () => ({ openLink: (url: string) => openLink(url) }))
await import('../../i18n')
const { toastPrOpened } = await import('./prToast')

/** The newest success toast. */
const last = () =>
  toast.getToasts().at(-1) as { title?: unknown; action?: { label: string; onClick: () => void } }

test('names the PR number and View opens it', () => {
  toastPrOpened('https://github.com/o/r/pull/42')
  expect(last().title).toBe('Pull request #42 opened')
  expect(last().action?.label).toBe('View')
  last().action?.onClick()
  expect(openLink).toHaveBeenCalledWith('https://github.com/o/r/pull/42')
})

test('a URL without a number still says it opened', () => {
  toastPrOpened('https://example.com/pr')
  expect(last().title).toBe('Pull request opened')
})
