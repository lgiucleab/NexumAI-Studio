/** Shortcuts the user can change (Phase 4 §6.9.4): new keys work at once and are shown everywhere. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const K = en.keys

test('new keys open the Jump palette, the old ones no longer do, and the hint follows', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.shortcuts, { exact: true }).click()
  const jump = page.getByRole('button', { name: K.changeOf.replace('{{name}}', K.name.jump) })
  await jump.click()
  await expect(page.getByRole('status').filter({ hasText: K.press })).toBeVisible()
  await page.keyboard.press('Control+Shift+L')
  await expect(page.getByText(K.changed)).toBeVisible()
  // The same keys as another one: both say so.
  await page.getByRole('button', { name: K.changeOf.replace('{{name}}', K.name.sidechat) }).click()
  await page.keyboard.press('Control+j')
  await expect(page.getByText(K.also.replace('{{names}}', K.name.terminal))).toBeVisible()
  await jump.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/shortcuts.png', animations: 'disabled' })
  await page.keyboard.press('Escape')

  await expect(page.getByText('Ctrl+Shift+L')).toHaveCount(1)
  const palette = page.getByRole('dialog')
  await page.keyboard.press('Control+k')
  await expect(palette).toHaveCount(0)
  await page.keyboard.press('Control+Shift+L')
  await expect(palette).toBeVisible()
})
