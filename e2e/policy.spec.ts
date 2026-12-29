/** A company policy (Phase 4 §6.9.6): what it decides is locked, and a broken one says so. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openSettings } from './fixtures/settings'

test('updates and agents the organization decided are locked and say so', async ({ page }) => {
  await page.addInitScript(() => {
    window.__policy = { updates: 'check', allowed: ['claude'] }
  })
  await page.goto('/e2e/index.html')
  await openSettings(page, 'general')
  // The app's own updates and the agents'.
  await expect(page.getByText(en.policy.set)).toHaveCount(2)
  await expect(page.getByRole('switch', { name: en.updates.agents.title })).toBeDisabled()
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

test('what the organization switched off says who did, and cannot be switched on', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__policy = {
      denied: ['phone', 'sync', 'bots', 'cookieImport', 'autoAccountSwitch'],
      modes: [{ client: 'claude', modes: ['plan', null] }],
      organization: 'Acme'
    }
  })
  await page.goto('/e2e/index.html')
  await openSettings(page, 'sync')
  await expect(page.getByText('Set by Acme')).toBeVisible()
  await page.screenshot({ path: 'test-results/policy-sync.png', animations: 'disabled' })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: en.rail.more }).click()
  await page.getByRole('menuitem', { name: en.rail.pages.phone }).click()
  await expect(page.getByText(en.policy.phone, { exact: true })).toBeVisible()
  await expect(page.getByText('Set by Acme')).toBeVisible()
  await expect(page.getByRole('button', { name: en.phone.add })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/policy-phone.png', animations: 'disabled' })
})
