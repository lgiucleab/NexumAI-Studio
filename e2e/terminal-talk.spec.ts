/** What was said while the chat was open as a terminal (Orca parity): between two dividers, or said to be missing. */
import { expect, test } from '@playwright/test'

test('the talk stands between dividers, and talk that is not here is said to be missing', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Add a test for the login', attachments: [] },
      { type: 'text_delta', text: 'Done. The test is in login.test.ts.' },
      { type: 'cli_view' },
      { type: 'user_message', text: 'Now test the wrong password too', attachments: [] },
      { type: 'text_delta', text: 'Added two cases. Both pass.' },
      { type: 'cli_closed', shown: true, remembered: true },
      { type: 'user_message', text: 'Thanks', attachments: [] },
      { type: 'cli_view' },
      { type: 'cli_closed', shown: false, remembered: true }
    ]
  })
  await page.goto('/e2e/index.html')
  await page.getByText('Fix the login bug').first().click()
  const chat = page.getByTestId('pane')
  await expect(chat.getByText(/^Terminal view · .+ to .+/)).toHaveCount(2)
  await expect(chat.getByText('Added two cases. Both pass.')).toBeVisible()
  await expect(chat.getByText('Back in the chat')).toHaveCount(1)
  await expect(
    chat.getByText("What was said there isn't shown here. Claude still remembers it.")
  ).toBeVisible()
})
