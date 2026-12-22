/** Plan mode, forks and side questions from the composer and the answers (Phase 4 §6.2.6). */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Add rate limits', attachments: [] },
      { type: 'text_delta', text: 'The limiter is in place.' },
      { type: 'user_message', text: 'Use a token bucket', attachments: [] },
      { type: 'text_delta', text: 'It uses one now.' }
    ]
  })
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
})

/** The last call of `cmd`. */
const last = (page: Page, cmd: string) =>
  page.evaluate((c) => window.__ipc.findLast((i) => i.cmd === c)?.args, cmd)

test('an answer forks into a tab beside the chat', async ({ page }) => {
  await page.getByText('The limiter is in place.').hover()
  await page.getByRole('button', { name: en.chat.fork }).first().click()
  await expect(page.getByRole('tab', { name: /\(fork\)/ })).toBeVisible()
  expect(await last(page, 'sessions_fork')).toMatchObject({
    id: 'sess-1',
    before: [1, 'Use a token bucket']
  })
})

test('/btw asks in the right panel and leaves the chat alone', async ({ page }) => {
  const box = page.getByTestId('pane').locator('[data-composer]')
  await box.pressSequentially('/btw Why a bucket?')
  await expect(box).toHaveValue('Why a bucket?')
  await expect(page.getByText(en.chat.own.sideChip, { exact: true })).toBeVisible()
  await box.press('Enter')
  await expect(page.locator('[data-side-chat]').getByText(/^Fixed: the token/)).toBeVisible()
  expect(await last(page, 'sessions_send')).toMatchObject({ id: 'fork-1', text: 'Why a bucket?' })
  await expect(box).toHaveValue('')
})
