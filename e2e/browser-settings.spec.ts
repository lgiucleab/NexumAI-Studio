/** Settings → Browser and links in replies, in a real browser (Phase 4 §6.6.6). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const T = en.settings.browser

test('a profile is added, picked for new tabs, and chosen from the page menu', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  const settings = page.getByRole('dialog', { name: en.settings.title })
  await settings.getByRole('button', { name: en.settings.sections.browser, exact: true }).click()
  await settings.getByRole('button', { name: T.addProfile }).click()
  await page.getByRole('textbox', { name: T.addProfile }).fill('Work')
  await page.keyboard.press('Enter')
  await settings.getByRole('radio', { name: 'Work' }).click()
  await expect(settings.getByText(T.clearBody.replace('{{name}}', 'Work'))).toBeVisible()
  await settings.getByRole('button', { name: T.importInto.replace('{{name}}', 'Work') }).click()
  const dialog = page.getByRole('dialog', {
    name: en.browser.import.title.replace('{{name}}', 'Work')
  })
  await dialog.getByRole('checkbox', { name: /github/ }).click()
  await dialog.getByText('linear.app').click()
  await page.screenshot({ path: 'test-results/browser-import.png' })
  await dialog.getByRole('button', { name: en.browser.import.go.replace('{{n}}', '2') }).click()
  await expect(settings.getByText(/Chrome · Personal · sites: 2/)).toBeVisible()
  await settings.getByRole('combobox', { name: T.search }).click()
  await page.getByRole('option', { name: 'Kagi' }).click()
  await expect(settings.getByRole('combobox', { name: T.search })).toHaveText('Kagi')
  await page.screenshot({ path: 'test-results/browser-settings.png' })
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: en.tabs.new }).first().click()
  await page.getByRole('menuitem', { name: en.changes.browser }).click()
  await page.getByRole('textbox', { name: en.browser.address }).fill('https://example.com/')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: en.browser.menu }).click()
  const profile = page.getByRole('menuitem', { name: en.browser.profile.title })
  await expect(profile).toContainText('Work')
  await profile.hover()
  await expect(page.getByRole('menuitemradio', { name: 'Work' })).toBeChecked()
  await page.screenshot({ path: 'test-results/browser-profile-menu.png' })
})
