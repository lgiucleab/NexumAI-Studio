// e2e helper for the right panel's activity bar: opens a tool from the bar, or from More when
// the tool doesn't fit beside the panel button.
import type { Page } from '@playwright/test'
import en from '../../src/i18n/en.json' with { type: 'json' }

/** Clicks the tool named `name` in the activity bar, through its More menu if it overflowed. */
export async function openTool(page: Page, name: string): Promise<void> {
  const bar = page.getByRole('toolbar', { name: en.changes.tools })
  const button = bar.getByRole('button', { name, exact: true })
  if (await button.isVisible()) {
    await button.click()
    return
  }
  await bar.getByRole('button', { name: en.changes.moreTools }).click()
  await page.getByRole('menuitem', { name, exact: true }).click()
}
