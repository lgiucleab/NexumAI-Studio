// Chat appearance (spec 4.4) in the real page: Settings → Chat and the chat header's gear menu
// change the chat's width and text size, and keep them after a reload.
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const c = en.settings.chat

test.use({ viewport: { width: 1280, height: 760 } })

/** The value of a page-wide CSS variable (passed as an argument: page functions lose closures). */
const cssVar = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)

test("Settings → Chat's width and the gear's text size reach the chat, and stay", async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page
    .getByRole('navigation', { name: en.settings.title })
    .getByRole('button', { name: en.settings.sections.chat })
    .click()
  await page.getByRole('radio', { name: c.wide }).click()
  expect(await cssVar(page, '--chat-content-max-width')).toBe('60rem')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: en.chat.settings }).click()
  await page.getByRole('menuitem', { name: c.increase }).click()
  await expect(page.getByText('14 px')).toBeVisible()
  await page.keyboard.press('Escape')
  const box = page.locator('textarea[data-composer]')
  expect(await box.evaluate((el) => getComputedStyle(el).fontSize)).toBe('14px')
  await page.reload()
  // Wait for the app to boot before reading what it applied.
  await expect(page.getByText(session.title).first()).toBeVisible()
  expect(await cssVar(page, '--chat-font-size')).toBe('14px')
  expect(await cssVar(page, '--chat-content-max-width')).toBe('60rem')
})
