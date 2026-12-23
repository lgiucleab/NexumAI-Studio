/** A chat on an SSH host (Phase 4 §6.8.4): "Run on" in the draft, the row's chip, its accounts. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const T = en.ssh
const HOST = '0198c5a2-7c1e-7000-8000-000000000001'

test.use({ viewport: { width: 1280, height: 760 } })

test('a chat is made on a host, with the folder and the sign-in it has there', async ({ page }) => {
  // A repository with a commit: worktrees need one.
  await page.addInitScript(() => void (window.__loginChanged = true))
  await page.goto('/e2e/index.html')
  await expect(page.getByText(session.title).first()).toBeVisible()
  await page.getByRole('button', { name: en.sidebar.newSession, exact: true }).click()
  await page.getByRole('textbox', { name: en.chat.placeholder }).fill('Fix login')
  const runOn = (name: string) =>
    page.getByRole('button', { name: T.runOnNow.replace('{{name}}', name) })

  // A host is added, trusted and given its helper without leaving the draft.
  await runOn(T.here).click()
  await page.getByRole('button', { name: T.addHost }).click()
  const add = page.getByRole('dialog', { name: T.addHost })
  await add.getByRole('button', { name: 'web' }).click()
  await add.getByRole('button', { name: T.addYes, exact: true }).click()
  await page.getByRole('button', { name: T.trustYes }).click()
  await page.getByRole('button', { name: T.install, exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  await runOn(T.here).click()
  await page.getByRole('button', { name: 'web', exact: true }).click()
  const folder = page.getByRole('textbox', { name: T.folderOn.replace('{{name}}', 'web') })
  await folder.fill('~/nope')
  await folder.press('Enter')
  await expect(page.getByText(en.errors.ssh.folder)).toBeVisible()
  await folder.fill('~/code/app')
  await folder.press('Enter')
  await expect(folder).toHaveValue('/home/me/code/app')
  await expect(page.getByText(T.signedInThere)).toBeVisible()
  await expect(page.getByRole('button', { name: en.clients.codex })).toBeDisabled()
  await page.screenshot({ path: 'test-results/run-on.png', animations: 'disabled' })
  await page.keyboard.press('Escape')

  const pill = T.accountOn.replace('{{client}}', en.clients.claude).replace('{{name}}', 'web')
  await expect(page.getByRole('button', { name: pill })).toBeVisible()
  await expect(runOn('web')).toBeVisible()
  await page.screenshot({ path: 'test-results/run-on-draft.png', animations: 'disabled' })
  await page.getByRole('textbox', { name: en.chat.placeholder }).press('Enter')
  const request = await page.evaluate(
    () => window.__ipc.find((c) => c.cmd === 'sessions_create_worktree')?.args
  )
  expect(request).toMatchObject({ new: { host: HOST, accountId: 'claude-there' } })

  await page.evaluate((made) => window.__creation?.done(made), {
    ...session,
    id: 'sess-there',
    title: 'Fix login',
    accountId: 'claude-there',
    branch: 'nexum/fix-login',
    worktreePath: `/nexum-ssh/${HOST}/home/me/.nexum/worktrees/1`
  })
  await expect(page.getByTitle(T.state.on)).toHaveText('web')
  await page.screenshot({ path: 'test-results/run-on-chat.png', animations: 'disabled' })

  // The same sign-ins, from the host's menu.
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.ssh, { exact: true }).click()
  await page.getByRole('button', { name: T.manage.replace('{{name}}', 'web') }).click()
  await page.getByRole('menuitem', { name: T.accounts, exact: true }).click()
  const list = page.getByRole('dialog', { name: T.accountsOn.replace('{{name}}', 'web') })
  await expect(list.getByText(T.signedInThere)).toBeVisible()
  await page.screenshot({ path: 'test-results/ssh-accounts.png', animations: 'disabled' })
  await list.getByRole('button', { name: en.accounts.signIn }).click()
  await expect(
    page.getByRole('dialog', { name: en.accounts.signInTitle.replace('{{name}}', 'web') })
  ).toBeVisible()
  // The terminal says its size first.
  await expect
    .poll(() => page.evaluate(() => window.__ipc.find((c) => c.cmd === 'accounts_login')?.args))
    .toMatchObject({ id: 'codex-there' })
})
