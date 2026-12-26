/** The Phone page in a real browser: its three steps, turned on and off; and writing told both ways. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.phone

test('turning the phone on shows the code to scan and the number to compare', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.rail.more, exact: true }).click()
  await page.getByRole('menuitem', { name: en.rail.pages.phone }).click()
  await expect(page.getByText(T.step3)).toBeVisible()
  await expect(page.getByRole('img', { name: T.qr })).toBeHidden()
  await page.getByRole('button', { name: T.turnOn }).click()
  await expect(page.getByRole('img', { name: T.qr })).toBeVisible()
  await expect(page.getByText('123 456')).toBeVisible()
  await expect(page.getByText('iPhone · Safari')).toBeVisible()
  await page.getByRole('button', { name: T.turnOff }).click()
  await expect(page.getByText('123 456')).toBeHidden()
})

test('a chat shows that the phone writes in it, and tells the phone about its own', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  const box = page.getByRole('textbox', { name: en.chat.placeholder })
  await box.fill('hello')
  const told = () =>
    page.evaluate(() =>
      window.__ipc.filter((c) => c.cmd === 'phone_typing').map((c) => c.args as { on: boolean })
    )
  await expect.poll(async () => (await told()).map((c) => c.on)).toEqual([true])
  const before = await box.boundingBox()
  await page.evaluate(async () => {
    const { id } = window.__ipc.find((c) => c.cmd === 'phone_typing')!.args as { id: string }
    await (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> }
      }
    ).__TAURI_INTERNALS__.invoke('plugin:event|emit', {
      event: 'phone://typing',
      payload: { id, on: true }
    })
  })
  await expect(page.getByText(T.writing)).toBeVisible()
  expect(await box.boundingBox()).toEqual(before)
  await page.screenshot({ path: 'test-results/phone-writing.png' })
  // The phone went away without a word: the sign goes by itself.
  await expect(page.getByText(T.writing)).toBeHidden({ timeout: 8000 })
  await box.fill('')
  await expect.poll(async () => (await told()).map((c) => c.on)).toEqual([true, false])
})
