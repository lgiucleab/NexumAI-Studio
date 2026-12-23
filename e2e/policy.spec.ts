/** A company policy (Phase 4 §6.9.6): what it decides is locked, and a broken one says so. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

/** Opens Settings on `section`. */
async function settings(page: Page, section: string) {
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(section, { exact: true }).click()
}

test('updates and agents the organization decided are locked and say so', async ({ page }) => {
  await page.addInitScript(() => {
    window.__policy = { updates: 'check', allowed: ['claude'] }
  })
  await page.goto('/e2e/index.html')
  await settings(page, en.settings.sections.updates)
  await expect(page.getByText(en.policy.set)).toBeVisible()
  await expect(page.getByRole('radio', { name: en.updates.mode.check, exact: true })).toBeChecked()
  await expect(page.getByRole('radio', { name: en.updates.mode.off, exact: true })).toBeDisabled()
  await page.screenshot({ path: 'test-results/policy.png', animations: 'disabled' })
})

test('a policy that cannot be read says what it stops, where it is and why', async ({ page }) => {
  await page.addInitScript(() => {
    window.__policy = {
      noTelemetry: true,
      updates: 'check',
      allowed: [],
      problem: { place: '/etc/nexum/policy.json', reason: 'expected value at line 1' }
    }
  })
  await page.goto('/e2e/index.html')
  await expect(page.getByText(en.policy.broken)).toBeVisible()
  await expect(page.getByText('/etc/nexum/policy.json: expected value at line 1')).toBeVisible()
  await page.screenshot({ path: 'test-results/policy-broken.png', animations: 'disabled' })
})
