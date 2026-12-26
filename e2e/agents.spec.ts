/**
 * Agents and chat (Phase 4 §6.2) against the mocked backend: the Agents page
 * and what a chat does with the agent that runs it.
 */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { project, session } from './fixtures/data'
import { openSettings } from './fixtures/settings'

/** Opens the app and waits for the sidebar. */
async function boot(page: Page) {
  await page.goto('/e2e/index.html')
  await expect(page.locator(`[data-project-header="${project.name}"]`)).toBeVisible()
}

test('Settings → Agents lists every agent with its next step', async ({ page }) => {
  await page.addInitScript(() => {
    const agent = {
      installed: true,
      version: '1.0.0',
      needs: null,
      binary: 'agent',
      updates: false,
      severalAccounts: true,
      loginSlash: null,
      steers: true,
      terminal: true,
      docs: 'https://example.com'
    }
    window.__agents = [
      { ...agent, client: 'claude' },
      { ...agent, client: 'gemini', needs: '0.68.0' },
      { ...agent, client: 'open_code' },
      { ...agent, client: 'grok', installed: false, version: null },
      { ...agent, client: 'cursor', installed: false, version: null }
    ]
  })
  await boot(page)
  const dialog = page.getByRole('dialog', { name: en.settings.title })
  await openSettings(page, 'accounts', en.settings.agents.title)
  const list = dialog.getByRole('list', { name: en.settings.agents.title })
  await expect(list.getByRole('listitem')).toHaveCount(5)
  await expect(list.getByRole('button', { name: 'Update Gemini' })).toBeVisible()
  await dialog.getByRole('searchbox', { name: en.settings.agents.search }).fill('cur')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list.getByRole('button', { name: 'Install Cursor' })).toBeVisible()
})

test('a chat tab offers to continue in the terminal, restart and fork', async ({ page }) => {
  await boot(page)
  await page.getByText(session.title).first().click()
  // A chat alone has no tab row.
  await page.getByRole('button', { name: en.tabs.new }).click()
  await page.getByRole('menuitem', { name: en.tabs.newChat }).click()
  await page.getByRole('tab', { name: session.title }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: en.tabs.continueTerminal })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: en.tabs.handOff })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: en.chatMenu.fork })).toBeVisible()
})
