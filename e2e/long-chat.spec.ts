/** A long chat in a real browser: only a window of rows is in the DOM, and it opens at the end. */
import { expect, test } from '@playwright/test'
import { session } from './fixtures/data'

test('a 2,000-message chat renders a window of rows and opens at the last message', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__historyLength = 2000
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  // The sidebar previews the last answer too; look inside the chat's list.
  const chat = page.getByTestId('virtualized-list')
  await expect(chat.getByText('Answer 1999')).toBeInViewport()
  const rows = await page.locator('[data-key]').count()
  expect(rows).toBeGreaterThan(0)
  expect(rows).toBeLessThan(80)
  await expect(chat.getByText('Question 0', { exact: true })).toHaveCount(0)
})
