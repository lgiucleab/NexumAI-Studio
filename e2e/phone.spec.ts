/** The Phone page in a real browser: its three steps, turned on and off. */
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
