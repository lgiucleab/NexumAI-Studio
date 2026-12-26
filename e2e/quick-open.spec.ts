/** Quick Open: finding a file by its path, at a line, and beside what is open. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openLogin } from './fixtures/panel'

test('Ctrl+P finds files, marks why, and opens at a line or to the side', async ({ page }) => {
  await openLogin(page, { 'src/auth/limit.ts': 'one\ntwo\nthree\n' })
  await page.keyboard.press('Control+p')
  const dialog = page.getByRole('dialog', { name: en.quickOpen.title })
  const rows = dialog.getByRole('option')
  await expect(rows.first()).toContainText('login.ts')
  await expect(rows.first()).toContainText(en.quickOpen.recent)
  await page.keyboard.type('login')
  await expect(rows).toHaveCount(2)
  await expect(rows.last()).toContainText('login.js')
  await expect(rows.last()).toContainText(en.quickOpen.ignored)
  await dialog.getByRole('combobox').fill('authlim:3')
  await expect(rows).toHaveCount(1)
  await expect(dialog.getByText('Line 3')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('tab', { name: 'limit.ts' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('Ln 3, Col 1')).toBeVisible()

  await page.keyboard.press('Control+p')
  await page.keyboard.type('readme')
  await expect(rows).toHaveCount(1)
  await page.keyboard.press('Control+Enter')
  await expect(page.getByRole('tab', { name: 'README.md' })).toBeVisible()
  // Beside, so the other file still shows.
  await expect(page.getByText('Ln 3, Col 1')).toBeVisible()
})
