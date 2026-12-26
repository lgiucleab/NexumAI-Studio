/** The model menu with a real pointer: the "More models" panel stays while the pointer goes to it. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test('an older model is reached with the mouse, across the other rows', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  await page
    .getByRole('button', { name: /High|Medium|Default/ })
    .last()
    .click()
  const more = page.getByRole('menuitem', { name: en.chat.moreModels })
  await more.hover()
  const older = page.getByRole('menuitem', { name: 'Opus 5.5' })
  const [from, to] = [(await more.boundingBox())!, (await older.boundingBox())!]
  // Up and to the left, over the rows in between, about as fast as a hand moves.
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2]
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(
      x + ((to.x + to.width / 2 - x) * i) / 20,
      y + ((to.y + to.height / 2 - y) * i) / 20
    )
    await page.waitForTimeout(15)
  }
  await page.waitForTimeout(400)
  await expect(older).toBeVisible()
  await page.screenshot({ path: 'test-results/more-models.png', animations: 'disabled' })
  await older.click()
  await expect
    .poll(() =>
      page.evaluate(() => window.__ipc.findLast((i) => i.cmd === 'sessions_set_options')?.args)
    )
    .toMatchObject({ model: 'claude-opus-5-5' })
})
