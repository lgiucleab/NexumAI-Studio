/** Settings → MCP servers in a real browser (Phase 4 §6.7.3): the list, adding, changing, removing. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openSettings, unfold } from './fixtures/settings'

const T = en.mcp

/** The last arguments a command got. */
const sent = (page: Page, cmd: string) =>
  page.evaluate((c) => window.__ipc.findLast((x) => x.cmd === c)?.args, cmd)

/** Settings, on this section. */
const settings = (page: Page) => page.getByRole('dialog', { name: en.settings.title })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__moreProjects = ['website']
  })
  await page.goto('/e2e/index.html')
  await openSettings(page, 'connections')
})

test('the list tells where a server is on, its sign-in, and what is missing', async ({ page }) => {
  const linear = settings(page).getByRole('listitem', { name: 'linear' })
  await expect(linear.getByRole('button', { name: T.signIn })).toBeVisible()
  await expect(linear).toContainText(T.allProjects)
  const docs = settings(page).getByRole('listitem', { name: 'docs' })
  await expect(docs).toContainText('DOCS_TOKEN')
  await expect(docs).toContainText(T.health.works)
  // One the user made in the CLI is shown too.
  await unfold(page, T.others)
  const own = settings(page).getByRole('listitem', { name: 'postgres' })
  await expect(own).toContainText(T.health.failed)
  await expect(own.getByRole('button')).toHaveText([T.manage])
  await page.screenshot({ path: 'test-results/mcp.png' })
  await linear.getByRole('button', { name: T.signIn }).click()
  await expect
    .poll(() => sent(page, 'market_terminal'))
    .toMatchObject({ action: { kind: 'connectorSignIn', id: 'linear' } })
})

test('a known server is added to one project', async ({ page }) => {
  await settings(page).getByRole('button', { name: T.add }).click()
  const dialog = page.getByRole('dialog', { name: T.addTitle })
  await dialog.getByRole('combobox', { name: T.known }).click()
  await page.getByRole('option', { name: 'Notion' }).click()
  await expect(dialog.getByRole('textbox', { name: T.name, exact: true })).toHaveValue('notion')
  await dialog.getByRole('checkbox', { name: T.allProjects }).click()
  await expect(dialog.getByRole('button', { name: T.save })).toBeDisabled()
  await dialog.getByRole('checkbox', { name: 'website' }).click()
  await page.screenshot({ path: 'test-results/mcp-add.png' })
  await dialog.getByRole('button', { name: T.save }).click()
  await expect(dialog).toBeHidden()
  expect(await sent(page, 'mcp_servers_save')).toEqual({
    setup: { name: 'notion', target: 'https://mcp.notion.com/mcp', keys: [] },
    places: [{ accountId: 'acc-1', projectId: 'proj-2' }],
    had: []
  })
  await expect(settings(page).getByRole('listitem', { name: 'notion' })).toContainText('website')
})

test('a server set up in the agent is managed here from now on', async ({ page }) => {
  await unfold(page, T.others)
  const own = settings(page).getByRole('listitem', { name: 'postgres' })
  await own.getByRole('button', { name: T.manage }).click()
  const dialog = page.getByRole('dialog', { name: T.manageTitle.replace('{{name}}', 'postgres') })
  await expect(dialog.getByRole('checkbox', { checked: true }).first()).toBeDisabled()
  await dialog.getByRole('textbox', { name: T.target }).fill('npx -y pg-server')
  await page.screenshot({ path: 'test-results/mcp-manage.png' })
  await dialog.getByRole('button', { name: T.save }).click()
  await expect(dialog).toBeHidden()
  expect(await sent(page, 'mcp_servers_save')).toMatchObject({
    setup: { name: 'postgres', target: 'npx -y pg-server' },
    had: ['acc-1']
  })
})

test('what a CLI refuses stays in the dialog; a name in use is told', async ({ page }) => {
  await settings(page).getByRole('button', { name: T.add }).click()
  const dialog = page.getByRole('dialog', { name: T.addTitle })
  await dialog.getByRole('textbox', { name: T.name, exact: true }).fill('docs')
  await expect(dialog.getByText(T.nameUsed)).toBeVisible()
  await dialog.getByRole('textbox', { name: T.name, exact: true }).fill('mine')
  await dialog.getByRole('textbox', { name: T.target }).fill('https://refused.dev/mcp')
  await dialog.getByRole('button', { name: T.save }).click()
  await expect(dialog.getByRole('alert')).toContainText('already exists')
})

test('a server is turned off, and removed after a question', async ({ page }) => {
  const docs = settings(page).getByRole('listitem', { name: 'docs' })
  const options = docs.getByRole('button', { name: en.accounts.menu.replace('{{name}}', 'docs') })
  await options.click()
  await page.getByRole('menuitem', { name: T.edit }).click()
  const dialog = page.getByRole('dialog', { name: 'docs' })
  await dialog.getByRole('group', { name: T.accounts }).getByRole('checkbox').first().click()
  await dialog.getByRole('button', { name: T.save }).click()
  await expect(docs).toContainText(T.offEverywhere)
  await options.click()
  await page.getByRole('menuitem', { name: T.remove }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: T.remove }).click()
  // The CLI in the fixture still has it, so it moves to the servers Nexum didn't add.
  await expect(options).toBeHidden()
  expect(await sent(page, 'mcp_servers_remove')).toEqual({ name: 'docs' })
})
