/** Settings in the browser tests: opening it on a page, and opening what is folded there. */
import type { Page } from '@playwright/test'
import en from '../../src/i18n/en.json' with { type: 'json' }

/** Opens folds of the page shown, one after the other, by how their row starts. */
export async function unfold(page: Page, ...names: string[]) {
  for (const name of names) {
    await page
      .locator('summary')
      .filter({ hasText: new RegExp(`^${name.replace(/[()]/g, '\\$&')}`) })
      .click()
  }
}

/** Opens Settings from the profile menu, on `section`, with `folds` open. */
export async function openSettings(
  page: Page,
  section: keyof typeof en.settings.sections,
  ...folds: string[]
) {
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page
    .getByRole('navigation', { name: en.settings.title })
    .getByRole('button', { name: en.settings.sections[section], exact: true })
    .click()
  await unfold(page, ...folds)
}
