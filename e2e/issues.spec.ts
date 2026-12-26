/** The Tasks page in a real browser (Phase 4 §6.7.2): lists, an issue, the board, Integrations. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.issues
const S = en.settings.integrations

/** Opens the page, with one chat that already works on issue 471. */
async function open(page: Page) {
  await page.goto('/e2e/index.html')
  const { session } = await page.evaluate(async () => {
    const path = '/e2e/fixtures/data.ts'
    return (await import(path)) as { session: object }
  })
  await page.addInitScript(
    (chat) => {
      window.__sessions = [chat as never]
    },
    {
      ...session,
      id: 'linked',
      title: 'Dark theme',
      link: 'https://github.com/acme/demo-app/issues/471',
      worktreePath: '/w/dark'
    }
  )
  await page.reload()
  await page.getByRole('button', { name: en.rail.pages.tasks, exact: true }).click()
}

/** The last arguments a command got. */
const sent = (page: Page, cmd: string) =>
  page.evaluate((c) => window.__ipc.findLast((x) => x.cmd === c)?.args, cmd)

test.beforeEach(({ page }) => open(page))

test('the list is searched, and one row already has its worktree', async ({ page }) => {
  const row = page.getByRole('listitem', { name: 'Login fails with a plus sign in the email' })
  await expect(row).toContainText('#482')
  await expect(row).toContainText('bug')
  await expect(page.getByRole('listitem', { name: 'Export to CSV' })).toContainText(T.nobody)
  await page.screenshot({ path: 'test-results/tasks.png' })
  await page.getByRole('searchbox', { name: T.search }).fill('csv')
  await expect(row).toBeHidden()
  await page.getByRole('searchbox', { name: T.search }).fill('')
  await page.getByRole('radio', { name: T.mine }).click()
  await expect(page.getByRole('listitem', { name: 'Export to CSV' })).toBeHidden()
  await page.getByRole('radio', { name: en.rail.filters.all }).click()
  await page.getByRole('button', { name: T.hasWorktree }).click()
  await expect(page.getByRole('searchbox', { name: T.search })).toBeHidden()
})

test('Start work opens a draft named after the issue, with its link', async ({ page }) => {
  const row = page.getByRole('listitem', { name: 'Export to CSV' })
  await row.getByRole('button', { name: T.startWork }).click()
  await expect(page.getByRole('searchbox', { name: T.search })).toBeHidden()
  await expect(page.getByText('#479')).toBeVisible()
  await page.screenshot({ path: 'test-results/tasks-start.png' })
})

test('an issue opens beside the list, is changed and gets a comment', async ({ page }) => {
  await page.getByRole('radio', { name: T.sources.linear }).click()
  await page.getByRole('button', { name: 'Search is slow on big projects' }).click()
  const panel = page.getByRole('dialog')
  await expect(panel.getByText('50,000 files')).toBeVisible()
  await expect(panel.getByRole('combobox', { name: T.priority })).toContainText('High')
  await page.waitForTimeout(400)
  await page.screenshot({ path: 'test-results/tasks-issue.png' })
  await panel.getByRole('combobox', { name: T.state }).click()
  await page.getByRole('option', { name: 'Done' }).click()
  await expect(panel.getByRole('combobox', { name: T.state })).toContainText('Done')
  await panel.getByRole('combobox', { name: T.assignee }).click()
  await page.getByRole('option', { name: T.nobody }).click()
  await expect
    .poll(() => sent(page, 'issues_edit'))
    .toMatchObject({
      source: 'linear',
      id: 'u-214',
      edit: { type: 'assignee', id: null }
    })
  await panel.getByRole('textbox', { name: T.writeComment }).fill('Fixed in the next version.')
  await panel.getByRole('button', { name: T.comment, exact: true }).click()
  await expect(panel.getByRole('article')).toHaveCount(2)
  await expect(panel.getByRole('textbox', { name: T.writeComment })).toHaveValue('')
})

test('a new issue is made and opens', async ({ page }) => {
  await page.getByRole('button', { name: T.new }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('button', { name: T.create })).toBeDisabled()
  await dialog.getByRole('textbox', { name: T.title }).fill('Print view')
  await dialog.getByRole('button', { name: T.create }).click()
  await expect(page.getByRole('dialog', { name: 'Print view' })).toBeVisible()
  expect(await sent(page, 'issues_create')).toMatchObject({ source: 'github', title: 'Print view' })
})

test('pull requests, and a project as a board whose cards move', async ({ page }) => {
  await page.getByRole('radio', { name: T.kinds.pulls }).click()
  const pull = page.getByRole('listitem', { name: 'Faster start' })
  await expect(pull).toContainText(T.states.draft)
  await expect(pull.getByRole('button', { name: T.review })).toBeVisible()

  await page.getByRole('radio', { name: T.kinds.projects }).click()
  const todo = page.getByRole('region', { name: 'To do' })
  await expect(todo.getByRole('listitem', { name: 'Export to CSV' })).toBeVisible()
  await expect(page.getByRole('region', { name: T.noStatus })).toContainText('An idea')
  await page.screenshot({ path: 'test-results/tasks-board.png' })
  await todo.getByRole('button', { name: T.moveTo }).click()
  await page.getByRole('menuitem', { name: 'Done' }).click()
  await expect(page.getByRole('region', { name: 'Done' })).toContainText('Export to CSV')
})

test('a service without a key leads to Settings, where a wrong one is told', async ({ page }) => {
  await page.getByRole('radio', { name: T.sources.jira }).click()
  await page.getByRole('button', { name: T.openSettings }).click()
  const settings = page.getByRole('dialog', { name: en.settings.title })
  await expect(settings.getByText(S.connected)).toHaveCount(2)
  await page.screenshot({ path: 'test-results/integrations.png' })
  await settings.getByRole('button', { name: S.connect }).click()
  const dialog = page.getByRole('dialog', { name: 'Connect Jira' })
  await dialog.getByRole('textbox', { name: S.site }).fill('acme.atlassian.net')
  await dialog.getByLabel(S.key).fill('wrong')
  await dialog.getByRole('button', { name: S.connectNow }).click()
  await expect(dialog.getByRole('alert')).toHaveText(S.wrongKey)
  await page.screenshot({ path: 'test-results/integrations-jira.png' })
  await dialog.getByLabel(S.key).fill('right')
  await dialog.getByRole('button', { name: S.connectNow }).click()
  await expect(settings.getByText(S.connected)).toHaveCount(3)
})
