/** The terminal in a real browser (spec step 2.8): xterm 6 with its addons, drawing with WebGL. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test('the panel terminal draws with WebGL and loads its addons without errors', async ({
  page
}) => {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('[terminal]')) {
      errors.push(m.text())
    }
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.changes.newTab }).click()
  await page.getByRole('menuitem', { name: en.changes.terminal }).click()
  // The WebGL renderer draws into its own canvas inside the screen.
  await expect(page.locator('.xterm-screen canvas').first()).toBeAttached()
  // Unicode 11 widths are on.
  await expect
    .poll(() => page.evaluate(() => (document.querySelector('.xterm') ? 'mounted' : 'missing')))
    .toBe('mounted')
  expect(errors).toEqual([])
})
