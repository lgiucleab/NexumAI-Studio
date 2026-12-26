/** Extra windows (Phase 4 §6.8.1): moving a chat out of the main one, and what an extra one shows. */
import { expect, test } from '@playwright/test'

test('a chat moves to a new window from its tab', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText('Fix the login bug').first().click()
  const tab = page.getByRole('tab').first()
  const name = await tab.innerText()
  await tab.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to new window' }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'window_open').length))
    .toBe(1)
  const opened = await page.evaluate(
    () => window.__ipc.find((c) => c.cmd === 'window_open')?.args as { start: string }
  )
  expect(JSON.parse(opened.start)[0].tab.kind).toBe('session')
  await expect(page.getByRole('tab', { name })).toHaveCount(0)
})

test('an extra window shows its tabs without the sidebar', async ({ page }) => {
  await page.addInitScript(() => {
    window.__window = 'w-1'
  })
  await page.goto('/e2e/index.html')
  await expect(page.getByRole('tab')).toHaveCount(1)
  await expect(page.getByRole('textbox').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /sidebar/i })).toHaveCount(0)
  await page.getByRole('tab').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move to new window' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Move to window', exact: true }).hover()
  await expect(page.getByRole('menuitem', { name: 'Main window' })).toBeVisible()
})
