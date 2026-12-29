/** The Phone page in a real browser: a phone added, allowed and removed; and writing told both ways. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.phone

test('a phone is added by its code, allowed by its number, and removed', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.rail.more, exact: true }).click()
  await page.getByRole('menuitem', { name: en.rail.pages.phone }).click()
  await page.getByRole('button', { name: T.add }).click()
  await expect(page.getByRole('img', { name: T.qr })).toBeVisible()
  await page.evaluate(() =>
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> }
      }
    ).__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'phone://changed', payload: null })
  )
  await expect(page.getByText('123 456')).toBeVisible()
  await expect(page.getByRole('img', { name: T.qr })).toBeHidden()
  await page.getByRole('button', { name: T.allow, exact: true }).click()
  await expect(page.getByText('123 456')).toBeHidden()
  await page.getByRole('button', { name: `${en.common.remove} iPhone · Safari` }).click()
  await expect(page.getByText(T.none)).toBeVisible()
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

test('"Keep running" puts the icon beside the clock, from the Phone page', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.rail.more, exact: true }).click()
  await page.getByRole('menuitem', { name: en.rail.pages.phone }).click()
  const keep = page.getByRole('switch', { name: en.tray.keep })
  await expect(keep).not.toBeChecked()
  await keep.click()
  await expect(keep).toBeChecked()
  const menus = await page.evaluate(() =>
    window.__ipc.filter((c) => c.cmd === 'tray_set').map((c) => c.args as { menu: unknown[] })
  )
  expect(menus).toHaveLength(1)
  expect(JSON.stringify(menus[0].menu)).toContain(en.tray.quit)
  await page.screenshot({ path: 'test-results/tray-phone.png', animations: 'disabled' })
})
