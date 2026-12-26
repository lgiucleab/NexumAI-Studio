/** Settings stays two deep: what opens in a page never holds something else that opens. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openSettings } from './fixtures/settings'

test('no page of Settings has a fold inside a fold', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await openSettings(page, 'general')
  const pages = page.getByRole('navigation', { name: en.settings.title }).getByRole('button')
  for (let i = 0; i < (await pages.count()); i++) {
    await pages.nth(i).click()
    // A row's own settings are only made once it is opened.
    for (const fold of await page.getByRole('dialog').locator('summary').all()) {
      await fold.click()
    }
    await expect(page.locator('details details')).toHaveCount(0)
  }
})
