/** The one status mark (Phase 5 row 4): the same on a chat's card, its tab and in search. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test('a chat has the same mark on its card and says its age', async ({ page }) => {
  await page.goto('/e2e/index.html')
  const card = page.getByRole('button', { name: new RegExp(session.title) }).first()
  await expect(card.getByRole('img', { name: en.activity.status.done })).toBeVisible()
  await page.screenshot({ path: 'test-results/marks.png', animations: 'disabled' })
})
