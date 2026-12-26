/** The Resources panel (Phase 4 §6.9.5): opened from the status bar, End asks first. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const R = en.statusBar.resources

test('the status bar opens what uses the computer, and End stops a chat after asking', async ({
  page
}) => {
  await page.addInitScript(() =>
    localStorage.setItem('nexum.statusBar', JSON.stringify({ items: ['resources'] }))
  )
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: R.aria.replace('{{memory}}', '1.4 GB') }).click()
  await expect(page.getByText(R.note)).toBeVisible()
  await page.screenshot({ path: 'test-results/resources.png', animations: 'disabled' })
  await page.getByRole('button', { name: 'End Fix the login bug' }).click()
  await page.getByRole('dialog', { name: R.ask }).getByRole('button', { name: R.end }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.some((i) => i.cmd === 'sessions_stop')))
    .toBe(true)
  await expect(page.getByText(R.note)).toBeVisible()
})
