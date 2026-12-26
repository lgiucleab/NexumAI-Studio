/** Diffs drawn by @pierre/diffs in a real browser (spec step 2.13): chat edit cards and Review. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

test('an edit in the chat shows its diff, coloured, with counts', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Rename it', attachments: [] },
      {
        type: 'diff',
        path: 'src/login.ts',
        unified: '@@ -5 +5 @@\n-  return hash(pw)\n+  return hash(password)\n'
      },
      { type: 'text_delta', text: 'Done.' },
      {
        type: 'turn_end',
        cost_usd: null,
        is_error: false,
        duration_ms: 3000,
        context_tokens: null,
        context_window: null
      }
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
  // A theme plugin's colours reach it through these.
  await expect(rows.nth(1).locator('span[style*="--code-"]').first()).toBeAttached()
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
  await openTool(page, en.changes.changes)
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
  await expect(box).toBeFocused()
  await box.fill('Keep the old name too')
  // Enter adds it (another "Add" button sits elsewhere on the screen).
  await box.press('Enter')
  await expect(page.getByText('Keep the old name too')).toBeVisible()
  await expect(page.getByText(en.review.yourComment.replace('{{line}}', '5'))).toBeVisible()
})

test('Review: a drag over line numbers, or a Shift-click, comments on all of them', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__loginChanged = true
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.changes)
  await page.getByRole('button', { name: en.review.open }).click()
  await page
    .getByRole('button', { name: /login\.ts/ })
    .first()
    .click()
  const number = (n: number) =>
    page.locator(`diffs-container [data-column-number="${n}"]:not([data-line-type*="deletion"])`)
  const box = page.getByPlaceholder(en.review.commentPlaceholder)
  const title = (from: number, to: number) =>
    page.locator('diffs-container').getByText(`Lines ${from}–${to}`, { exact: true })
  await number(4).hover()
  await page.mouse.down()
  await number(6).hover()
  await page.mouse.up()
  await expect(title(4, 6)).toBeVisible()
  await box.press('Escape')
  await expect(box).toBeHidden()
  await number(4).click()
  await expect(box).toBeFocused()
  await number(5).click({ modifiers: ['Shift'] })
  await expect(title(4, 5)).toBeVisible()
  await box.fill('Return a 401')
  await box.press('Enter')
  await expect(page.getByText('Your comment · lines 4–5')).toBeVisible()
})

test('Review: the keyboard reaches a comment button per line, shown while it has focus', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__loginChanged = true
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.changes)
  await page.getByRole('button', { name: en.review.open }).click()
  await page
    .getByRole('button', { name: /login\.ts/ })
    .first()
    .click()
  await expect(page.locator('diffs-container [data-line]')).toHaveCount(5)
  const line6 = page.getByRole('button', { name: en.review.comment.replace('{{line}}', '6') })
  await expect(line6).not.toBeInViewport()
  // Tab from the chunk's Keep button lands on the first line's button.
  await page.getByRole('button', { name: en.review.keep, exact: true }).last().focus()
  await page.keyboard.press('Tab')
  await expect(
    page.getByRole('button', { name: en.review.comment.replace('{{line}}', '4') }).first()
  ).toBeFocused()
  await expect(line6).toBeVisible()
  await line6.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByPlaceholder(en.review.commentPlaceholder)).toBeFocused()
})
