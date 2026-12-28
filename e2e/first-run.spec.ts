/** The first run (approved UI audit 2): one question per screen, then the Getting started list. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.onboarding

/** A new install with Claude's CLI on it and no account. */
async function fresh(page: Page) {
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
    window.__noProjects = true
    window.__accounts = 0
    window.__agents = [
      { ...agent, client: 'claude' },
      { ...agent, client: 'gemini', installed: false, version: null }
    ]
    window.__clientCheck = { installed: true, method: null, node: 'ok', commands: [] }
  })
  await page.goto('/e2e/index.html')
}

test('first the agent, then the project', async ({ page }) => {
  await fresh(page)
  await page.evaluate(() => (window.__signIns = [true]))
  await expect(page.getByRole('heading', { name: T.agent.title })).toBeVisible()
  // The one that is installed is picked; one that isn't says it will be installed.
  await expect(page.getByRole('radio', { name: /Claude/ })).toBeChecked()
  await page.getByRole('radio', { name: /Gemini/ }).click()
  await expect(page.getByRole('button', { name: /^Install Gemini/ })).toBeVisible()
  await page.getByRole('radio', { name: /Claude/ }).click()
  await page.getByRole('button', { name: /^Sign in to Claude/ }).click()
  await expect(page.getByText(en.accounts.signInWaiting)).toBeVisible()
  await expect(page.getByRole('heading', { name: T.open.title })).toBeVisible()
})

test('a project can be a copy or a new folder', async ({ page }) => {
  await fresh(page)
  await page.getByRole('button', { name: T.agent.skip }).click()
  await page.getByRole('button', { name: T.open.clone }).click()
  const choose = page.getByRole('button', { name: T.open.choose })
  await expect(choose).toBeDisabled()
  await page.getByLabel(T.open.link).fill('https://github.com/owner/tool')
  // No place picked: nothing happens, and the link stays.
  await choose.click()
  await expect(page.getByLabel(T.open.link)).toHaveValue('https://github.com/owner/tool')
  await page.evaluate(() => {
    window.__pickFolder = '/code'
    window.__fail.projects_clone = { code: 'project.exists', message: '/code/tool' }
  })
  await choose.click()
  await expect(page.getByRole('alert')).toContainText(en.errors.project.exists)
  await choose.click()
  await expect(page.locator('[data-project-header="tool"]')).toBeVisible()
  // Having skipped is remembered: the agent is not asked for again.
  await page.reload()
  await expect(page.getByRole('heading', { name: T.open.title })).toBeVisible()
})

test('Getting started has four steps with their buttons', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: new RegExp(T.title) }).click()
  const list = page.getByRole('dialog', { name: T.title })
  await expect(list.getByRole('listitem')).toHaveCount(4)
  await list.getByRole('button', { name: T.actions.notifications }).click()
  await expect(list.getByRole('button', { name: T.actions.notifications })).toHaveCount(0)
  await list.getByRole('button', { name: T.hideList }).click()
  await expect(page.getByRole('button', { name: new RegExp(T.title) })).toHaveCount(0)
})
