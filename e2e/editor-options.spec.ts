/** The file editor's status bar and options: Git blame, word wrap and Vim's keys. */
import { expect, test, type Page } from '@playwright/test'
import { openLogin } from './fixtures/panel'

/** Starts with these editor choices already made. */
const prefer = (page: Page, prefs: Record<string, boolean>) =>
  page.addInitScript((p) => localStorage.setItem('nexum.editorPrefs', JSON.stringify(p)), prefs)

/** What is drawn after the cursor's line. */
const inline = (page: Page) => page.locator('.nexum-blame')

test('the cursor line names its last author; an edit hides it until saved', async ({ page }) => {
  await openLogin(page)
  await page.locator('.view-line').filter({ hasText: 'async function' }).click()
  await expect(inline(page)).toContainText('Ana, 3 days ago · Limit login attempts')
  await expect(page.getByText('Ln 4, Col')).toBeVisible()
  await expect(page.getByText('TypeScript', { exact: true })).toBeVisible()
  // End stays by the code, not after the drawn text.
  await page.keyboard.press('End')
  await page.keyboard.type(' // x')
  await expect(inline(page)).toHaveCount(0)
  await expect(page.locator('.view-lines')).toContainText('{ // x')
  await expect(inline(page)).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(inline(page)).toContainText('Not committed yet')
})

test('Alt+Z turns word wrap off and on', async ({ page }) => {
  await openLogin(page, { 'src/login.ts': `const login = '${'word '.repeat(200)}'\n` })
  const lines = page.locator('.view-line')
  await expect.poll(() => lines.count()).toBeGreaterThan(5)
  await lines.first().click()
  await page.keyboard.press('Alt+z')
  await expect.poll(() => lines.count()).toBeLessThan(4)
  await page.keyboard.press('Alt+z')
  await expect.poll(() => lines.count()).toBeGreaterThan(5)
})

test("Vim's keys: modes, a command, and :w saves", async ({ page }) => {
  await prefer(page, { vim: true, autosave: false })
  await openLogin(page)
  await page.locator('.view-line').first().click()
  await expect(page.getByText('--NORMAL--')).toBeVisible()
  await page.keyboard.type('ggdd')
  await expect(page.locator('.view-lines')).not.toContainText('import')
  await page.keyboard.type('Ohello')
  await expect(page.getByText('--INSERT--')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.type(':w')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => window.__files['src/login.ts'])).toMatch(/^hello\n/)
})
