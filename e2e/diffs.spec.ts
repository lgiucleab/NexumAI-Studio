/** Diffs drawn by @pierre/diffs in a real browser (spec step 2.13): chat edit cards and Review. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test('an edit in the chat shows its diff, coloured, with counts', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Rename it' },
      {
        type: 'diff',
        path: 'src/login.ts',
        unified: '@@ -5 +5 @@\n-  return hash(pw)\n+  return hash(password)\n'
      },
      { type: 'text_delta', text: 'Done.' },
      { type: 'turn_end', cost_usd: null, is_error: false, duration_ms: 3000 }
    ]
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: /Worked for/ }).click()
  await expect(page.getByText('+1 −1')).toBeVisible()
  // Playwright's CSS reaches into the diff's shadow root.
  const rows = page.locator('diffs-container [data-line]')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(1)).toContainText('return hash(password)')
  // The shared highlighter coloured the code.
  await expect(rows.nth(1).locator('span[style*="--diffs-token"]').first()).toBeAttached()
  expect(errors).toEqual([])
})

test('Review: a click on a line number opens a comment that shows under the line', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__loginChanged = true
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.review.open }).click()
  await page
    .getByRole('button', { name: /login\.ts/ })
    .first()
    .click()
  const added = page.locator(
    'diffs-container [data-column-number="5"][data-line-type="change-addition"]'
  )
  await added.click()
  const box = page.getByPlaceholder(en.review.commentPlaceholder)
  await box.fill('Keep the old name too')
  // Enter adds it (another "Add" button sits elsewhere on the screen).
  await box.press('Enter')
  await expect(page.getByText('Keep the old name too')).toBeVisible()
  await expect(page.getByText(en.review.yourComment.replace('{{line}}', '5'))).toBeVisible()
})
