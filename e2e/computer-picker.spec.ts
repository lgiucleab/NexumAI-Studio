/** The computer picker in Settings (Phase 5 row 9): Agents and Accounts of a host. */
import { expect, test, type Page } from '@playwright/test'
import type { HostRow } from '../src/lib/api'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openSettings, unfold } from './fixtures/settings'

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

/** Opens Settings on Accounts and agents, with the agents shown. */
async function settings(page: Page, ...folds: string[]) {
  await page.goto('/e2e/index.html')
  await openSettings(page, 'accounts', ...folds)
}

test('without a host there is no picker', async ({ page }) => {
  await settings(page, en.settings.agents.title)
  await expect(page.getByRole('searchbox', { name: en.settings.agents.search })).toBeVisible()
  await expect(page.getByRole('combobox', { name: en.settings.computer })).toHaveCount(0)
})

test('Accounts and agents follows the picked computer; other pages have no picker', async ({
  page
}) => {
  await page.addInitScript((r) => void (window.__hosts = [r]), row)
  await settings(page, en.settings.agents.title)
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

  // The choice holds, and only on this page is it shown.
  const nav = page.getByRole('navigation', { name: en.settings.title })
  await nav.getByRole('button', { name: en.settings.sections.chat, exact: true }).click()
  await expect(picker).toHaveCount(0)
  await nav.getByRole('button', { name: en.settings.sections.accounts, exact: true }).click()
  await expect(there).toBeVisible()

  // A host that went away says so and connects from here.
  await page.evaluate((id) => window.__changeHost(id, { state: 'off', helper: null }), ID)
  await expect(page.getByRole('button', { name: en.ssh.connect, exact: true })).toBeVisible()
  await picker.click()
  await page.getByRole('option', { name: en.ssh.here }).click()
  await unfold(page, en.settings.agents.title)
  await expect(page.getByRole('searchbox', { name: en.settings.agents.search })).toBeVisible()
})
