/** Live usage (Phase 4 §6.9.3): asked for once, one row for each provider, a switch for each. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import type { FakeUsage } from './fixtures/usage'

const none = {
  five_hour_pct: null,
  five_hour_resets_at: null,
  seven_day_pct: null,
  seven_day_resets_at: null
}
const hours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()
const USAGE: FakeUsage[] = [
  {
    client: 'claude',
    state: 'ok',
    usage: {
      five_hour_pct: 92,
      five_hour_resets_at: hours(1.2),
      seven_day_pct: 41,
      seven_day_resets_at: hours(80)
    }
  },
  {
    client: 'cursor',
    state: 'ok',
    usage: { ...none, long: { kind: 'month', pct: 83, resets_at: hours(200) } }
  },
  { client: 'codex', state: 'ok', usage: { ...none, five_hour_pct: 34 } },
  { client: 'gemini', state: 'old', usage: none }
]

test('the first look asks; a yes fills every row, and one provider can be turned off', async ({
  page
}) => {
  await page.addInitScript((u) => void (window.__usage = u), USAGE)
  await page.goto('/e2e/index.html')
  const usage = page.getByRole('button', { name: en.statusBar.usage, exact: true })
  await usage.click()
  const ask = page.getByRole('dialog', { name: en.usage.ask.title })
  await expect(ask).toBeVisible()
  expect(await page.evaluate(() => window.__asked)).toBeUndefined()
  await page.screenshot({ path: 'test-results/usage-ask.png', animations: 'disabled' })
  await ask.getByRole('button', { name: en.usage.ask.yes }).click()
  await expect(page.getByText('Sign-in is old. Use Gemini once, then refresh.')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /details and accounts/ })).toHaveCount(4)
  await expect(usage).toContainText('92')
  await expect(usage).toContainText('83')
  await page.screenshot({ path: 'test-results/usage.png', animations: 'disabled' })
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.usage, { exact: true }).last().click()
  await page.getByRole('switch', { name: en.clients.cursor }).click()
  await page.screenshot({ path: 'test-results/usage-settings.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(usage).not.toContainText('83')
})
