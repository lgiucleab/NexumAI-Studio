/** Child chats and several selected chats in the sidebar (Phase 4 §6.1.6). */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const chat = (id: string, title: string, extra = {}) => ({ ...session, id, title, ...extra })
const extra = [
  chat('kid-1', 'Payment form', { nestParentId: session.id, branch: 'nexum/payment-form' }),
  chat('kid-2', 'Address lookup', { nestParentId: session.id, branch: 'nexum/address-lookup' }),
  chat('old', 'Old spike', { branch: 'nexum/old-spike', worktreePath: '/w/old' })
]
const row = (page: Page, title: string) =>
  page.locator('aside').getByRole('button', { name: new RegExp(`^${title}`) })
/** The arguments of every call to a command so far. */
const calls = (page: Page, cmd: string) =>
  page.evaluate((c) => window.__ipc.filter((i) => i.cmd === c).map((i) => i.args), cmd)

test.beforeEach(async ({ page }) => {
  await page.addInitScript((list) => void (window.__sessions = list), extra)
  await page.goto('/e2e/index.html')
  await expect(row(page, 'Payment form')).toBeVisible()
})

test('a parent folds its children and starts new ones', async ({ page }) => {
  const parent = row(page, session.title)
  await parent.getByTitle('Child chats: 2').click()
  await expect(row(page, 'Payment form')).toHaveCount(0)
  await parent.getByTitle('Child chats: 2').click()
  await expect(row(page, 'Payment form')).toBeVisible()

  await parent.click({ button: 'right' })
  await page.getByRole('menuitem', { name: en.chatMenu.more }).click()
  await page.getByRole('menuitem', { name: en.multi.sleep }).click()
  await page.getByRole('menuitem', { name: 'With children (2)' }).click()
  await expect
    .poll(async () => (await calls(page, 'sessions_stop')).length, { timeout: 3000 })
    .toBe(3)

  await row(page, 'Payment form').click({ button: 'right' })
  await page.getByRole('menuitem', { name: en.chatMenu.more }).click()
  await page.getByRole('menuitem', { name: en.childChats.new }).click()
  await expect(page.getByText('Child of Payment form')).toBeVisible()
  await page.getByRole('button', { name: en.childChats.detach }).click()
  await expect(page.getByText('Child of Payment form')).toHaveCount(0)
})

test('⌘-click and Shift-click select chats that one menu acts on', async ({ page }) => {
  await row(page, 'Payment form').click({ modifiers: ['ControlOrMeta'] })
  await row(page, 'Old spike').click({ modifiers: ['Shift'] })
  await expect(page.locator('aside [aria-pressed=true]')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(page.locator('aside [aria-pressed=true]')).toHaveCount(0)

  await row(page, 'Payment form').click({ modifiers: ['ControlOrMeta'] })
  await row(page, 'Old spike').click({ modifiers: ['ControlOrMeta'] })
  await row(page, 'Old spike').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete 2…' }).click()
  await page.getByRole('checkbox', { name: en.multi.removeWorktrees }).check()
  await page.getByRole('button', { name: en.common.delete, exact: true }).click()
  await expect.poll(async () => (await calls(page, 'sessions_delete')).length).toBe(2)
  expect(await calls(page, 'sessions_delete')).toMatchObject([
    { id: 'kid-1', removeWorktree: true },
    { id: 'old', removeWorktree: true }
  ])
})
