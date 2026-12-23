/** The computer picker in Settings (Phase 5 row 9): Agents and Accounts of a host. */
import { expect, test, type Page } from '@playwright/test'
import type { HostRow } from '../src/lib/api'
import en from '../src/i18n/en.json' with { type: 'json' }

/** A connected host's id. */
const ID = '0198c5a2-7c1e-7000-8000-000000000001'
/** The host. */
const row: HostRow = {
  host: { id: ID, name: 'build-server', host: 'build', inUse: true },
  state: 'on',
  helper: 'on',
  running: 0,
  address: 'me@build',
  through: null,
  error: null,
  machine: null
}

/** Opens Settings on a section. */
async function settings(page: Page, section: 'agents' | 'accounts') {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByRole('button', { name: en.settings.sections[section], exact: true }).click()
}

test('without a host there is no picker', async ({ page }) => {
  await settings(page, 'agents')
  await expect(page.getByRole('searchbox', { name: en.settings.agents.search })).toBeVisible()
  await expect(page.getByRole('combobox', { name: en.settings.computer })).toHaveCount(0)
})

test('Agents and Accounts follow the picked computer; other pages have no picker', async ({
  page
}) => {
  await page.addInitScript((r) => void (window.__hosts = [r]), row)
  await settings(page, 'agents')
  const picker = page.getByRole('combobox', { name: en.settings.computer })
  await expect(picker).toHaveText(en.ssh.here)
  await picker.click()
  await page.getByRole('option', { name: 'build-server' }).click()
  const there = page.getByRole('list', {
    name: en.ssh.accountsOn.replace('{{name}}', 'build-server')
  })
  await expect(there.getByRole('listitem').first()).toBeVisible()
  await expect(page.getByRole('searchbox', { name: en.settings.agents.search })).toHaveCount(0)
  await page.screenshot({ path: 'test-results/computer-picker.png', animations: 'disabled' })

  // The choice holds on the other page that differs, and only there is it shown.
  await page.getByRole('button', { name: en.settings.sections.accounts, exact: true }).click()
  await expect(there).toBeVisible()
  await page.getByRole('button', { name: en.settings.sections.usage, exact: true }).click()
  await expect(picker).toHaveCount(0)
  await page.getByRole('button', { name: en.settings.sections.agents, exact: true }).click()

  // A host that went away says so and connects from here.
  await page.evaluate((id) => window.__changeHost(id, { state: 'off', helper: null }), ID)
  await expect(page.getByRole('button', { name: en.ssh.connect, exact: true })).toBeVisible()
  await picker.click()
  await page.getByRole('option', { name: en.ssh.here }).click()
  await expect(page.getByRole('searchbox', { name: en.settings.agents.search })).toBeVisible()
})
