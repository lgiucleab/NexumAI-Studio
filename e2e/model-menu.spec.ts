/** The model window in a real browser: everything fits, a search finds an older model, and it is picked. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test('an older model is found by typing and picked', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  await page
    .getByRole('button', { name: /High|Medium|Default/ })
    .last()
    .click()
  const box = page.getByRole('dialog', { name: en.chat.options.model })
  await expect(box.getByRole('slider')).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/model-window.png', animations: 'disabled' })
  await page.keyboard.type('opus 5.5')
  await page.keyboard.press('Enter')
  await expect
    .poll(() =>
      page.evaluate(() => window.__ipc.findLast((i) => i.cmd === 'sessions_set_options')?.args)
    )
    .toMatchObject({ model: 'claude-opus-5-5' })
})
