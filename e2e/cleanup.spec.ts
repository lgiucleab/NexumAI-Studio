/** Worktree cleanup: the dialog, kept branches and the rules in Settings (Phase 4 §6.1.7). */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { project, session } from './fixtures/data'

const c = en.cleanup
const worktree = (sessionId: string, title: string, extra = {}) => ({
  sessionId,
  projectId: project.id,
  title,
  activeAt: Date.now(),
  changes: 0,
  unpushed: 0,
  merged: false,
  untouched: false,
  inUse: false,
  rules: [],
  ...extra
})
const found = [
  worktree('typo', 'Fix typo in README', { merged: true, rules: ['merged'] }),
  worktree('old', 'Old spike', { activeAt: 0, rules: [] }),
  worktree('form', 'Payment form', { changes: 3 }),
  worktree('busy', 'Long task', { merged: true, inUse: true })
]
const chats = found.map((w) => ({
  ...session,
  id: w.sessionId,
  title: w.title,
  branch: `nexum/${w.sessionId}`,
  worktreePath: `/w/${w.sessionId}`
}))
/** The arguments of every call to a command so far. */
const calls = (page: Page, cmd: string) =>
  page.evaluate((k) => window.__ipc.filter((i) => i.cmd === k).map((i) => i.args), cmd)

test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    ([w, s]) => {
      window.__worktrees = w
      window.__sessions = s
    },
    [found, chats] as [never, never]
  )
  await page.goto('/e2e/index.html')
})

test('removing by hand asks before losing changes and lists the branches kept', async ({
  page
}) => {
  await page.locator('[data-project-header]').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: c.open }).click()
  const dialog = page.getByRole('dialog', { name: c.title })
  await expect(dialog.getByText('1.4 GB')).toBeVisible()
  await dialog.getByRole('checkbox', { name: c.selectAll }).click()
  await expect(dialog.getByText('2 selected · frees 1.7 GB')).toBeVisible()
  await expect(dialog.getByRole('checkbox', { name: 'Payment form' })).not.toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: 'Long task' })).toBeDisabled()

  await dialog.getByRole('checkbox', { name: 'Payment form' }).click()
  await dialog.getByRole('button', { name: 'Remove worktrees (3)' }).click()
  await expect(dialog.getByRole('alert')).toContainText('Payment form')
  expect(await calls(page, 'cleanup_remove')).toEqual([])
  await dialog.getByRole('button', { name: c.loseConfirm }).click()

  await expect(page.getByText('Worktrees removed: 3')).toBeVisible()
  expect(await calls(page, 'cleanup_remove')).toMatchObject([
    { sessionId: 'typo', changes: false },
    { sessionId: 'old', changes: false },
    { sessionId: 'form', changes: true }
  ])
  await page.getByRole('button', { name: c.kept.review }).click()
  const kept = page.getByRole('dialog', { name: c.kept.title })
  await expect(kept.getByText(/Commits not in main: 4/)).toBeVisible()
  await expect(kept.getByRole('button', { name: c.kept.delete })).toBeDisabled()
  await kept.getByRole('checkbox', { name: 'nexum/old-spike' }).click()
  await kept.getByRole('button', { name: c.kept.delete }).click()
  await expect
    .poll(() => calls(page, 'branches_delete'))
    .toMatchObject([{ branches: [{ name: 'nexum/old-spike', commit: 'c1' }] }])
})

test('turning a rule on lists what it removes now and asks first', async ({ page }) => {
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByRole('button', { name: en.settings.sections.cleanup }).click()
  await expect(page.getByText('1 match now')).toBeVisible()
  await page.getByRole('switch', { name: c.rule.merged }).click()
  const ask = page.getByRole('dialog', { name: c.confirmTitle })
  await expect(ask).toContainText('Fix typo in README')
  await ask.getByRole('button', { name: en.common.cancel }).click()
  expect(await calls(page, 'cleanup_save')).toEqual([])

  await page.getByRole('switch', { name: c.rule.merged }).click()
  await ask.getByRole('button', { name: c.confirm }).click()
  await expect(page.getByRole('switch', { name: c.rule.merged })).toBeChecked()
  expect(await calls(page, 'cleanup_run')).toHaveLength(1)
  // Nothing matches this one now: saved at once.
  await page.getByRole('switch', { name: c.rule.inactive }).click()
  await expect(page.getByRole('switch', { name: c.rule.inactive })).toBeChecked()
})
