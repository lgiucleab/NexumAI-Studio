/** The message rail, Find in chat and Reply (Phase 4 §6.2.7). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__history = Array.from({ length: 80 }, (_, n) => [
      { type: 'user_message', text: `Question ${n}`, attachments: [] },
      { type: 'text_delta', text: `The **answer** to ${n}.${n % 40 === 3 ? ' A limiter.' : ''}` }
    ]).flat()
  })
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  await expect(page.getByTestId('pane').getByText('Question 79')).toBeInViewport()
})

test('find searches the whole history, not only what is drawn', async ({ page }) => {
  const pane = page.getByTestId('pane')
  await pane.locator('[data-composer]').press('ControlOrMeta+f')
  const field = page.getByRole('textbox', { name: en.chat.find.label })
  await field.pressSequentially('limiter')
  await expect(page.getByRole('search')).toContainText('1 / 2')
  await expect(pane.getByText('The answer to 3. A limiter.')).toBeInViewport()
  await field.press('Enter')
  await expect(pane.getByText('The answer to 43. A limiter.')).toBeInViewport()
  const marked = () =>
    page.evaluate(() =>
      [...(CSS.highlights.get('chat-find-active') ?? [])].map((r) => (r as Range).toString())
    )
  await expect.poll(marked).toEqual(['limiter'])
  await field.press('Escape')
  await expect(field).toHaveCount(0)
  expect(await marked()).toEqual([])
})

test('the rail previews a message and goes to it', async ({ page }) => {
  const pane = page.getByTestId('pane')
  const mark = page.getByRole('button', { name: 'Go to: Question 0' })
  await mark.hover()
  await expect(page.locator('[data-slot=hover-card-content]')).toContainText('The answer to 0.')
  await mark.click()
  await expect(pane.getByText('Question 0', { exact: true })).toBeInViewport()
})

test('a reply carries a quote of the answer and shows it in the bubble', async ({ page }) => {
  const pane = page.getByTestId('pane')
  await pane.getByText('The answer to 79.').hover()
  await pane.getByRole('button', { name: en.chat.reply.action }).last().click()
  const box = pane.locator('[data-composer]')
  await box.pressSequentially('Why?')
  await box.press('Enter')
  const sent = await page.evaluate(
    () => window.__ipc.findLast((i) => i.cmd === 'sessions_send')?.args
  )
  expect(sent).toMatchObject({
    text: '> Replying to the earlier message from Claude:\n> The answer to 79.\n\nWhy?'
  })
  await expect(pane.getByRole('button', { name: en.chat.reply.cancel })).toHaveCount(0)
  await expect(pane.getByText('Replying to the earlier message')).toHaveCount(0)
})
