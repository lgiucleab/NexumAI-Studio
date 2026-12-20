// The Jump palette (Phase 3 item 2) in the real page: ⌘K / Ctrl-K opens it on the recent chats,
// typing narrows it with the Create row last, Enter opens the chat, and Esc closes it.
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.use({ viewport: { width: 1280, height: 760 } })

/** Presses ⌘K on a Mac and Ctrl-K elsewhere, as the app reads it. */
async function jumpKey(page: Page) {
  const mac = await page.evaluate(() => /Mac/.test(navigator.userAgent))
  await page.keyboard.press(mac ? 'Meta+k' : 'Control+k')
}

test('⌘K jumps to a chat by name', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await expect(page.getByRole('button', { name: en.profileMenu.open })).toBeVisible()
  await jumpKey(page)
  const input = page.getByRole('combobox', { name: en.jump.placeholder })
  await expect(input).toBeFocused()
  await expect(page.getByText(en.jump.sections.recent)).toBeVisible()
  await input.fill('login')
  const options = page.getByRole('option')
  await expect(options.first()).toContainText('Fix the login bug')
  await expect(options.last()).toContainText(en.jump.create.replace('{{text}}', 'login'))
  await page.keyboard.press('Enter')
  await expect(input).toHaveCount(0)
  await expect(page.getByPlaceholder(en.chat.placeholder)).toBeVisible()
})

test('Esc closes it', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await expect(page.getByRole('button', { name: en.profileMenu.open })).toBeVisible()
  await jumpKey(page)
  await expect(page.getByRole('combobox', { name: en.jump.placeholder })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('combobox', { name: en.jump.placeholder })).toHaveCount(0)
})
