/** The follow-up queue above the composer (Phase 4 §6.2.2). */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const working = { ...session, id: 'busy', title: 'Busy chat', status: 'running' as const }
/** The arguments of every call to a command so far. */
const calls = (page: Page, cmd: string) =>
  page.evaluate((c) => window.__ipc.filter((i) => i.cmd === c).map((i) => i.args), cmd)

test('messages written while the agent works queue, move, change and go out', async ({ page }) => {
  await page.addInitScript((s) => void (window.__sessions = [s]), working)
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Busy chat/ })
    .click()
  const box = page.getByPlaceholder(en.followUps.placeholder)
  await box.fill('Add tests')
  await box.press('Enter')
  await box.fill('Update the docs')
  await box.press('Enter')
  const queue = page.getByRole('region', { name: en.followUps.list })
  await expect(queue.getByText('2 queued')).toBeVisible()

  // Edited in the composer, which gives back what was being typed.
  await box.fill('half a thought')
  await queue.getByRole('button', { name: en.followUps.edit }).first().click()
  await expect(page.locator('[data-composer]')).toHaveValue('Add tests')
  await page.locator('[data-composer]').press('End')
  await page.locator('[data-composer]').pressSequentially(' too')
  await page.locator('[data-composer]').press('Enter')
  await expect(queue.getByText('Add tests too')).toBeVisible()
  await expect(box).toHaveValue('half a thought')
  await box.fill('')

  // Moved with the keyboard.
  await queue.getByRole('button', { name: en.followUps.move }).first().focus()
  await page.keyboard.press('Space')
  await page.waitForTimeout(100)
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(100)
  await page.keyboard.press('Space')
  await expect(queue.getByRole('listitem').first()).toContainText('Update the docs')

  await queue.getByRole('button', { name: en.followUps.steer, exact: true }).first().click()
  await expect(queue.getByText('1 queued')).toBeVisible()
  expect(await calls(page, 'follow_ups_send')).toMatchObject([{ ids: ['f2'] }])
  await queue.getByRole('button', { name: en.followUps.delete }).click()
  await expect(queue).toHaveCount(0)
})
