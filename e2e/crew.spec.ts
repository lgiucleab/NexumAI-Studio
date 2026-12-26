/** A coordinator and its workers in a real browser (Phase 4 §6.7.4). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.teams.crew

test('a coordinator is started, and its chat shows its workers and what they ask', async ({
  page
}) => {
  await page.addInitScript(() => {
    // The fixture project is a repository here: a crew needs one.
    window.__loginChanged = true
  })
  await page.goto('/e2e/index.html')
  await page.locator('[data-project-header]').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: en.teams.add }).click()
  const dialog = page.getByRole('dialog', { name: en.teams.new.title })
  const start = dialog.getByRole('button', { name: T.start, exact: true })
  await dialog.getByRole('textbox', { name: T.name }).fill('Release 0.4')
  await expect(start).toBeDisabled()
  await dialog.getByRole('textbox', { name: T.goal }).fill('Get the release ready')
  await page.screenshot({ path: 'test-results/crew-new.png' })
  await start.click()
  await expect(dialog).toBeHidden()
  const made = await page.evaluate(
    () => window.__ipc.findLast((x) => x.cmd === 'coordinator_create')?.args
  )
  expect(made).toMatchObject({
    new: { name: 'Release 0.4', goal: 'Get the release ready', permissionMode: null }
  })
  const card = page.getByRole('region', { name: T.workers })
  await expect(card.getByRole('listitem')).toHaveCount(3)
  await expect(card).toContainText('Asks: keep the old page?')
  await page.screenshot({ path: 'test-results/crew.png' })
  // A worker's own chat has no workers.
  await card.getByRole('button', { name: /Update the docs/ }).click()
  await expect(card).toBeHidden()
})
