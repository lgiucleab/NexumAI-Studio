/** Automations in a real browser (Phase 4 §6.7.1): the list, one's runs, and making one. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.automations

test.beforeEach(async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.rail.pages.automations }).click()
})

test('the list says when each runs, and one opens on its runs', async ({ page }) => {
  const row = page.getByRole('row', { name: 'Weekday repo audit' })
  await expect(row).toContainText('Weekdays')
  await expect(row).toContainText(T.status.done)
  await expect(page.getByRole('row', { name: 'Dependency updates' })).toContainText(T.paused)
  await page.screenshot({ path: 'test-results/automations.png' })
  await row.getByRole('switch').click()
  await expect(row).toContainText(T.paused)

  await page.getByRole('button', { name: 'Weekday repo audit' }).click()
  await expect(page.getByText(T.reasons.check)).toBeVisible()
  await page.getByRole('button', { name: T.details }).click()
  await expect(page.getByText('nothing new')).toBeVisible()
  await page.screenshot({ path: 'test-results/automation-runs.png' })
  await page.getByRole('button', { name: T.runNow }).click()
  await expect(page.getByText(T.status.running)).toBeVisible()
  await page.getByRole('button', { name: T.openChat }).first().click()
  await expect(page.getByRole('button', { name: T.runNow })).toBeHidden()
})

test('one is made from a template, or from its task alone', async ({ page }) => {
  await page.getByRole('button', { name: T.new }).click()
  const dialog = page.getByRole('dialog')
  const create = dialog.getByRole('button', { name: T.create })
  await expect(create).toBeDisabled()
  await expect(dialog.getByRole('textbox', { name: T.name, exact: true })).toBeHidden()
  await page.screenshot({ path: 'test-results/automation-short.png' })
  await dialog.getByRole('button', { name: T.fromTemplate }).click()
  await page.getByRole('menuitem', { name: T.templates.release.name }).click()
  await dialog.getByText(en.settings.more).click()
  await expect(dialog.getByRole('textbox', { name: T.name, exact: true })).toHaveValue(
    T.templates.release.name
  )
  await dialog.getByRole('switch', { name: T.whileClosed }).click()
  await page.screenshot({ path: 'test-results/automation-new.png' })
  await create.click()
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('row', { name: T.templates.release.name })).toBeVisible()
  const sent = await page.evaluate(
    () => window.__ipc.findLast((c) => c.cmd === 'automations_save')!.args
  )
  expect(sent).toMatchObject({
    id: null,
    setup: {
      schedule: 'FREQ=WEEKLY;BYDAY=TH;BYHOUR=14;BYMINUTE=0',
      permissionMode: null,
      // The fixture project is no repository, so it can only work in its folder.
      worktree: false,
      whileClosed: true,
      enabled: true,
      graceMinutes: 1440
    }
  })

  // Without a name of its own, it is called what its task starts with.
  await page.getByRole('button', { name: T.new }).click()
  await dialog.getByRole('textbox', { name: T.ask }).fill('Look for dead links\nin the docs')
  await create.click()
  await expect(page.getByRole('row', { name: 'Look for dead links' })).toBeVisible()
})

test('a schedule of its own that never runs is refused, and one is deleted', async ({ page }) => {
  await page.getByRole('button', { name: 'Dependency updates' }).click()
  await page.getByRole('button', { name: T.edit }).click()
  const dialog = page.getByRole('dialog')
  await expect(
    dialog.getByRole('heading', { name: T.editTitle.replace('{{name}}', 'Dependency updates') })
  ).toBeVisible()
  const custom = dialog.getByRole('textbox', { name: T.when.custom })
  await expect(custom).toHaveValue('0 9 1 * *')
  await custom.fill('never')
  await expect(dialog.getByText(T.when.invalid)).toBeVisible()
  await expect(dialog.getByRole('button', { name: T.save })).toBeDisabled()
  await dialog.getByRole('button', { name: T.cancel }).click()

  await page.getByRole('button', { name: T.more }).click()
  await page.getByRole('menuitem', { name: T.remove }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: T.remove }).click()
  await expect(page.getByRole('row', { name: 'Weekday repo audit' })).toBeVisible()
  await expect(page.getByRole('row', { name: 'Dependency updates' })).toBeHidden()
})
