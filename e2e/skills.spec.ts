/** Shared skills in a real browser (Phase 4 §6.7.7): share, copy, take back, and add from a link. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.market.share

test('a skill is shared after its files are shown, taken back, and one is added from a link', async ({
  page,
  context
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.rail.more, exact: true }).click()
  await page.getByRole('menuitem', { name: en.rail.pages.skills }).click()
  await page.getByRole('button', { name: /release-notes/ }).click()
  await page.getByRole('button', { name: T.button, exact: true }).click()

  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Files: 3')
  await expect(dialog).toContainText('Scripts: 1')
  await dialog.getByText('scripts/collect.sh').click()
  await expect(dialog.getByText('git log --oneline')).toBeVisible()
  await dialog.screenshot({ path: 'test-results/skill-share.png' })
  await dialog.getByRole('button', { name: T.create }).click()
  await expect(dialog).toContainText('https://sync.nexumai.dev/s/new')
  await dialog.screenshot({ path: 'test-results/skill-link.png' })
  await dialog.getByRole('button', { name: T.copy }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    'https://sync.nexumai.dev/s/new'
  )
  await page.keyboard.press('Escape')
  await expect(page.getByText('sent something unexpected')).toHaveCount(0)

  await page.getByRole('button', { name: en.market.catalog.add, exact: true }).click()
  const mine = dialog.getByRole('region', { name: T.mine })
  await expect(mine.getByRole('listitem')).toHaveCount(2)
  await page.screenshot({ path: 'test-results/skill-links.png' })
  const link = dialog.getByRole('textbox', { name: T.paste })
  await link.fill('https://sync.nexumai.dev/s/other')
  await dialog.getByRole('button', { name: T.look }).click()
  await expect(dialog.getByRole('alert')).toHaveText(en.errors.skills.gone)
  await mine
    .getByRole('listitem')
    .filter({ hasText: 'code-review' })
    .getByRole('button', { name: T.takeBack })
    .click()
  await expect(mine.getByRole('listitem')).toHaveCount(1)
  await link.fill('https://sync.nexumai.dev/s/new')
  await dialog.getByRole('button', { name: T.look }).click()
  await expect(dialog).toContainText(T.careful)
  await dialog.screenshot({ path: 'test-results/skill-add.png' })
  await dialog.getByRole('button', { name: /^Add to / }).click()
  await expect(dialog).toBeHidden()
})
