/** A chat stopped by a usage limit (Phase 4 §6.2.4–5): it waits, or moves to another account. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

/** Opens the chat and sends a message whose turn ends at a limit. */
async function hitLimit(page: Page) {
  await page.addInitScript(() => {
    window.__reply = [
      {
        type: 'limit',
        message: "You've hit your session limit",
        resets_at: new Date(Date.now() + 3_600_000).toISOString()
      },
      {
        type: 'turn_end',
        cost_usd: null,
        duration_ms: 10,
        is_error: true,
        context_tokens: null,
        context_window: null
      }
    ]
  })
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  await page.locator('[data-composer]').fill('Go')
  await page.locator('[data-composer]').press('Enter')
}

test('it says when it goes on by itself, and can be told not to', async ({ page }) => {
  await hitLimit(page)
  const bar = page.getByRole('status').filter({ hasText: 'hit its usage limit' })
  await expect(bar).toContainText(en.limit.willContinue)
  await bar.getByRole('button', { name: /^Don't continue at/ }).click()
  await expect(bar).toContainText(en.limit.wontContinue)
  await expect(bar.getByRole('button', { name: en.limit.continueAuto })).toBeVisible()
})

test('Claude stays on its account unless switching is turned on', async ({ page }) => {
  await page.addInitScript(() => void (window.__accounts = 2))
  await hitLimit(page)
  const bar = page.getByRole('status').filter({ hasText: 'hit its usage limit' })
  await expect(bar).toContainText(en.limit.willContinue)
  expect(
    await page.evaluate(() => window.__ipc.some((i) => i.cmd === 'sessions_switch_account'))
  ).toBe(false)
})

test('with switching on and a second account it moves there and goes on', async ({ page }) => {
  await page.addInitScript(() => {
    window.__accounts = 2
    localStorage.setItem('nexum.chatPrefs', '{"switches":["claude"]}')
  })
  await hitLimit(page)
  await expect
    .poll(() => page.evaluate(() => window.__ipc.filter((i) => i.cmd === 'sessions_send').length))
    .toBe(2)
  const args = (cmd: string) =>
    page.evaluate((c) => window.__ipc.findLast((i) => i.cmd === c)?.args, cmd)
  expect(await args('sessions_switch_account')).toMatchObject({ id: 'sess-1', accountId: 'acc-2' })
  expect(await args('sessions_send')).toMatchObject({ text: en.limit.prompt })
})
