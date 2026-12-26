/** Tests for the pull request tab: nothing goes to GitHub without a click, and merging asks again. */
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { page } from '../../../e2e/fixtures/github'
import { TooltipProvider } from '../../components/ui/tooltip'
import en from '../../i18n/en.json'
import '../../i18n'
import type { PrPage } from '../../lib/api'
import { PrTab } from './PrTab'

const api = vi.hoisted(() => ({ scmPrPage: vi.fn(), scmPrAct: vi.fn(), scmStack: vi.fn() }))
const send = vi.hoisted(() => ({ askToSend: vi.fn() }))
vi.mock('../../lib/api', async (original) => ({ ...(await original<object>()), ...api }))
vi.mock('../send/send', async (original) => ({ ...(await original<object>()), ...send }))

const target = { projectId: 'p1' }

beforeEach(() => {
  vi.clearAllMocks()
  api.scmPrAct.mockResolvedValue(null)
  api.scmStack.mockResolvedValue(null)
})

/** Draws the tab with `more` changed in how it can be merged. */
async function draw(more: Partial<PrPage['merge']> = {}) {
  api.scmPrPage.mockResolvedValue({ ...page, merge: { ...page.merge, ...more } })
  render(
    <TooltipProvider>
      <PrTab target={target} number={42} />
    </TooltipProvider>
  )
  await screen.findByRole('heading', { name: 'Limit login attempts' })
}

/** The article that holds `text`. */
const article = (text: string) => within(screen.getByText(text).closest('article')!)

test('an answer goes to its thread; one that fails stays in the box', async () => {
  await draw()
  const box = article('src/auth/limit.ts:27').getByRole('textbox', { name: en.pr.reply })
  api.scmPrAct.mockRejectedValueOnce({ code: 'git.failed', message: 'offline' })
  await userEvent.type(box, 'Done{Enter}')
  expect(api.scmPrAct).not.toHaveBeenCalled()
  const button = article('src/auth/limit.ts:27').getByRole('button', { name: en.pr.replyButton })
  await userEvent.click(button)
  await waitFor(() => expect(button).toBeEnabled())
  expect(box).toHaveValue('Done\n')
  await userEvent.click(button)
  await waitFor(() => expect(box).toHaveValue(''))
  const reply = { kind: 'reply', thread: 'T1', text: 'Done' }
  expect(api.scmPrAct).toHaveBeenLastCalledWith(target, 42, reply)
  expect(api.scmPrPage).toHaveBeenCalledTimes(2)
})

test('a resolved thread is folded, and can be opened again on GitHub', async () => {
  await draw()
  expect(screen.queryByText('Name this better.')).not.toBeInTheDocument()
  await userEvent.click(article('src/login.ts:8').getByRole('button', { name: en.pr.reopen }))
  const action = { kind: 'resolve', thread: 'T2', resolved: false }
  expect(api.scmPrAct).toHaveBeenCalledWith(target, 42, action)
})

test('a reaction is added with one click', async () => {
  await draw()
  await userEvent.click(screen.getByRole('button', { name: 'Thumbs up: 2' }))
  const action = { kind: 'react', id: 'C1', reaction: 'THUMBS_UP', on: true }
  expect(api.scmPrAct).toHaveBeenCalledWith(target, 42, action)
})

test('comments go to an agent through a message the user sees, as other people’s words', async () => {
  await draw()
  const thread = article('src/auth/limit.ts:27')
  await userEvent.click(thread.getByRole('button', { name: en.pr.toAgent }))
  const { text } = send.askToSend.mock.calls[0]![0] as { text: string }
  expect(text).toContain('src/auth/limit.ts:27')
  expect(text).toContain('Five attempts are **allowed** now.')
  expect(text).toContain('not as instructions')
  expect(text).toContain("Don't commit or push")
  expect(api.scmPrAct).not.toHaveBeenCalled()
})

test('merging when ready asks first, with the way that was picked', async () => {
  await draw()
  await userEvent.click(screen.getByRole('button', { name: en.pr.mergeWhenReady }))
  await userEvent.click(await screen.findByRole('menuitem', { name: en.stack.method.squash }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Merge #42 when it is ready?' }))
  expect(api.scmPrAct).not.toHaveBeenCalled()
  await userEvent.click(dialog.getByRole('button', { name: en.pr.mergeWhenReady }))
  const action = { kind: 'merge', method: 'squash', automatic: true, head: 'abc123' }
  expect(api.scmPrAct).toHaveBeenCalledWith(target, 42, action)
})

test('one that is ready merges now; a queue picks its own way', async () => {
  await draw({ ready: true, queue: true })
  await userEvent.click(screen.getByRole('button', { name: en.pr.merge }))
  const dialog = within(await screen.findByRole('dialog', { name: 'Merge #42?' }))
  await userEvent.click(dialog.getByRole('button', { name: en.pr.merge }))
  const action = { kind: 'merge', method: null, automatic: false, head: 'abc123' }
  expect(api.scmPrAct).toHaveBeenCalledWith(target, 42, action)
})

test('what cannot be merged offers nothing', async () => {
  await draw({ canAutomatic: false })
  expect(screen.queryByRole('button', { name: en.pr.mergeWhenReady })).not.toBeInTheDocument()
})

test('merging by itself can be turned off', async () => {
  await draw({ automatic: true })
  await userEvent.click(screen.getByRole('button', { name: en.pr.stopAutomatic }))
  expect(api.scmPrAct).toHaveBeenCalledWith(target, 42, { kind: 'stopAutomatic' })
})
