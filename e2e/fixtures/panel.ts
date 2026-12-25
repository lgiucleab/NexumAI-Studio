// e2e helper for the right panel's activity bar: opens a tool from the bar, or from More when
// the tool has no place of its own there. The panel opens first when it is closed.
import { expect, type Page } from '@playwright/test'
import en from '../../src/i18n/en.json' with { type: 'json' }
import { session } from './data'

/** Clicks the tool named `name` in the activity bar, through its More menu if it overflowed. */
export async function openTool(page: Page, name: string): Promise<void> {
  const bar = page.getByRole('toolbar', { name: en.changes.tools })
  if (!(await bar.isVisible())) {
    await page.getByRole('button', { name: en.changes.togglePanel }).click()
  }
  const button = bar.getByRole('button', { name, exact: true })
  if (await button.isVisible()) {
    await button.click()
    return
  }
  await bar.getByRole('button', { name: en.changes.moreTools }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}

/** Opens a second tab of a tool that has a button in the bar, as a Ctrl-click does (sent as an
 * event: on a Mac a real one is a right click). */
export async function openAnother(page: Page, name: string): Promise<void> {
  const bar = page.getByRole('toolbar', { name: en.changes.tools })
  await bar.getByRole('button', { name, exact: true }).dispatchEvent('click', { ctrlKey: true })
}

/** Opens login.ts, beside these other project files. */
export async function openLogin(page: Page, files: Record<string, string> = {}) {
  await page.goto('/e2e/index.html')
  await page.evaluate((f) => Object.assign(window.__files, f), files)
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.files)
  await page.getByRole('button', { name: 'src', exact: true }).click()
  await page.getByText('login.ts').click()
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('login')
}
