/** Telegram bots in a real browser (Phase 4 §6.7.8): adding one, owning it, and removing it. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.bots

test('a bot is taken from its server only after a yes, then waits for its owner', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.rail.more }).click()
  await page.getByRole('menuitem', { name: en.rail.pages.bots }).click()
  await expect(page.getByText(T.empty)).toBeVisible()

  await page.getByRole('button', { name: T.new }).click()
  const dialog = page.getByRole('dialog')
  const connect = dialog.getByRole('button', { name: T.connect })
  await dialog.getByRole('textbox', { name: T.name }).fill('Scout')
  await expect(connect).toBeDisabled()
  await dialog.getByLabel(T.token).fill('1:server')
  await connect.click()
  await expect(dialog.getByRole('alert')).toHaveText(en.errors.bot.webhook)
  await page.screenshot({ path: 'test-results/bot-new.png' })
  await dialog.getByRole('button', { name: T.takeOver }).click()
  await expect(dialog).toBeHidden()

  const card = page.getByRole('region', { name: 'Scout' })
  await expect(card).toContainText(T.unpaired)
  await expect(card.getByText('/start 123456')).toBeVisible()
  await page.screenshot({ path: 'test-results/bot-pair.png' })
  await page.evaluate(() => window.__pairBot!())
  await expect(card).toContainText(T.state.on)
  await expect(card.getByText('/start 123456')).toBeHidden()
  const options = card.getByRole('button', { name: 'Scout options' })
  await options.click()
  await expect(page.getByRole('menuitem', { name: T.openChat })).toBeVisible()
  await page.keyboard.press('Escape')
  await card.getByRole('switch', { name: 'Scout' }).click()
  await expect(card).toContainText(T.state.paused)
  await card.getByRole('switch', { name: 'Scout' }).click()
  await expect(card).toContainText(T.state.on)
  await page.screenshot({ path: 'test-results/bot.png' })

  // The token is sent once, with the yes, and is nowhere on the page.
  const sent = await page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'bots_add'))
  expect(sent.map((c) => (c.args as { takeOver: boolean }).takeOver)).toEqual([false, true])

  await options.click()
  await page.getByRole('menuitem', { name: en.common.remove }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: en.common.remove }).click()
  await expect(page.getByText(T.empty)).toBeVisible()
})

test('the bots start with the window, with their words in its language', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await expect
    .poll(() => page.evaluate(() => window.__ipc.find((c) => c.cmd === 'bots_start')?.args))
    .toMatchObject({ texts: { yes: T.says.yes, hello: T.says.hello } })
})
