// Activity (Phase 3 item 1) in the real page: the rail's Activity inbox lists the finished chat and
// opens the chat; the sidebar bell swaps the project list for the Agents list and back.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.use({ viewport: { width: 1280, height: 760 } })

test('the Activity inbox lists a finished chat and opens it', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.locator('[data-rail-item="activity"]').click()
  const inbox = page.getByRole('list', { name: en.activity.title })
  const row = inbox.getByRole('listitem').first()
  await expect(row).toContainText(en.activity.status.done)
  await row.locator('button[data-row]').click()
  // Opening a row goes to the chat, as Orca's goes to the workspace.
  await expect(inbox).toHaveCount(0)
  await expect(page.getByPlaceholder(en.chat.placeholder)).toBeVisible()
})

test('the sidebar bell shows the Agents list, grouped by status', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.activity.viewActivity }).click()
  const list = page.getByRole('list', { name: en.activity.agents })
  await expect(
    list.getByRole('button', { name: new RegExp(en.activity.status.done) })
  ).toBeVisible()
  await page.getByRole('button', { name: en.activity.hideActivity }).click()
  await expect(list).toHaveCount(0)
})
