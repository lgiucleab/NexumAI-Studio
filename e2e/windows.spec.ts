/** Extra windows (Phase 4 §6.8.1): moving a chat out of the main one, and what an extra one shows. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

/** Opens "More" in the menu of the chat on screen. */
async function openMore(page: Page) {
  await page.getByRole('button', { name: en.chatMenu.options }).click()
  await page.getByRole('menuitem', { name: en.chatMenu.more }).hover()
}

test('a chat moves to a new window from its menu', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText('Fix the login bug').first().click()
  const title = page.getByRole('heading', { level: 1 })
  const name = await title.innerText()
  await openMore(page)
  await page.getByRole('menuitem', { name: 'Move to new window' }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'window_open').length))
    .toBe(1)
  const opened = await page.evaluate(
    () => window.__ipc.find((c) => c.cmd === 'window_open')?.args as { start: string }
  )
  expect(JSON.parse(opened.start)[0].tab.kind).toBe('session')
  await expect(page.getByRole('heading', { name })).toHaveCount(0)
})

test('an extra window shows its tabs without the sidebar', async ({ page }) => {
  await page.addInitScript(() => {
    window.__window = 'w-1'
  })
  await page.goto('/e2e/index.html')
  // A chat alone: its title, and no tab row.
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('tab')).toHaveCount(0)
  await expect(page.getByRole('textbox').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /sidebar/i })).toHaveCount(0)
  await openMore(page)
  await expect(page.getByRole('menuitem', { name: 'Move to new window' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Move to window', exact: true }).hover()
  await expect(page.getByRole('menuitem', { name: 'Main window' })).toBeVisible()
})
