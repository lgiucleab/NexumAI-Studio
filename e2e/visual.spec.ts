/**
 * Visual baselines of five screens (spec step 2.2: a CSS pipeline change must
 * not change how the app looks). Screenshots differ by OS font rendering, so
 * baselines are per platform and CI skips the comparison (see playwright.config.ts).
 */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

/** 0.1 % of the pixels may differ (anti-aliasing), as the spec allows. */
const SAME = { maxDiffPixelRatio: 0.001 }

test.use({ viewport: { width: 1280, height: 760 } })

/** Opens the app with the fixture chat selected. */
async function openChat(page: Page) {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await expect(page.getByPlaceholder(en.chat.placeholder)).toBeVisible()
}

/** Opens Settings on its Appearance page. */
async function openAppearance(page: Page) {
  await openChat(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.appearance, { exact: true }).click()
}

test('start screen', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await expect(page.getByRole('complementary').getByText(session.title)).toBeVisible()
  await expect(page).toHaveScreenshot('start.png', SAME)
})

test('chat', async ({ page }) => {
  await openChat(page)
  await expect(page).toHaveScreenshot('chat.png', SAME)
})

test('profile menu', async ({ page }) => {
  await openChat(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await expect(page.getByRole('menuitem', { name: en.settings.title })).toBeVisible()
  await expect(page).toHaveScreenshot('profile-menu.png', SAME)
})

test('settings, appearance', async ({ page }) => {
  await openAppearance(page)
  await expect(page).toHaveScreenshot('settings.png', SAME)
})

test('chat, light theme', async ({ page }) => {
  await openAppearance(page)
  await page
    .getByRole('radiogroup', { name: en.settings.theme })
    .getByRole('radio', { name: en.settings.light })
    .click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page).toHaveScreenshot('chat-light.png', SAME)
})
