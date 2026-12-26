/** "Rewind to here" on a sent message (Phase 4 §6.2.3). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test('a chat goes back to a message with its files, and Undo brings it back', async ({ page }) => {
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Add a login page', attachments: [] },
      { type: 'text_delta', text: 'The login page is ready.' },
      { type: 'user_message', text: 'Use OAuth instead', attachments: [] },
      { type: 'text_delta', text: 'It uses OAuth now.' }
    ]
  })
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  const pane = page.getByTestId('pane')
  const second = pane.getByText('Use OAuth instead')
  await second.hover()
  await page.getByRole('button', { name: en.rewind.action }).nth(1).click()
  const dialog = page.getByRole('dialog', { name: en.rewind.title })
  const files = dialog.getByRole('checkbox', { name: en.rewind.files })
  await expect(files).not.toBeChecked()
  await files.click()
  await dialog.getByRole('button', { name: en.rewind.runFiles }).click()
  await expect(page.locator('[data-composer]')).toHaveValue('Use OAuth instead')
  await expect(pane.getByText('It uses OAuth now.')).toHaveCount(0)
  await expect(pane.getByText('The login page is ready.')).toBeVisible()
  const run = await page.evaluate(() => window.__ipc.find((i) => i.cmd === 'rewind_run')?.args)
  expect(run).toMatchObject({ index: 1, text: 'Use OAuth instead', files: true })

  await page.getByRole('button', { name: en.rewind.undo, exact: true }).click()
  await expect(pane.getByText('It uses OAuth now.')).toBeVisible()
  await expect(page.locator('[data-composer]')).toHaveValue('')
})
