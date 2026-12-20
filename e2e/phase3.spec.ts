/**
 * One end-to-end test per Phase 3 screen that had none (spec 3.16): the app menu, Source Control,
 * the empty chat, the setup notice, background-result toasts and splitting tabs.
 */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

test('the ≡ app menu opens Settings from File (spec 3.4)', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.appMenu.open }).click()
  await page.getByRole('menuitem', { name: en.appMenu.file }).click()
  await page.getByRole('menuitem', { name: en.appMenu.settings }).click()
  await expect(page.getByRole('dialog', { name: en.settings.title })).toBeVisible()
})

test('Source Control stages a changed file (spec 3.5)', async ({ page }) => {
  await page.addInitScript(() => {
    window.__loginChanged = true
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.changes)
  // Row actions show on hover, as in Orca.
  await page.getByRole('button', { name: /^login\.ts src/ }).hover()
  await page.getByRole('button', { name: `${en.scm.stage} src/login.ts` }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.find((c) => c.cmd === 'scm_stage')?.args))
    .toMatchObject({ paths: ['src/login.ts'] })
})

test('a new chat shows the empty state, "the agent" until an account is picked (spec 3.6)', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.chat.newSession }).first().click()
  await expect(
    page.getByRole('heading', {
      name: en.chat.empty.title.replace('{{agent}}', en.chat.empty.agent)
    })
  ).toBeVisible()
})

test('the setup notice is not a modal and stays dismissed (spec 3.8)', async ({ page }) => {
  await page.addInitScript(() => {
    window.__clientCheck = {
      installed: false,
      method: { kind: 'script', command: 'install-claude' },
      node: 'ok',
      commands: ['install-claude']
    }
  })
  await page.goto('/e2e/index.html')
  // The rows load when Settings → Accounts shows This device; no dialog opens by itself.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByRole('button', { name: en.settings.sections.accounts }).click()
  await page.keyboard.press('Escape')
  const notice = page.getByRole('region', { name: en.setup.title })
  await expect(notice).toBeVisible()
  await notice.getByRole('button', { name: en.setup.dismiss }).click()
  await expect(notice).toHaveCount(0)
  await page.reload()
  await expect(page.getByText(session.title).first()).toBeVisible()
  await expect(page.getByRole('region', { name: en.setup.title })).toHaveCount(0)
})

test('adding a project says so in a toast (spec 3.9)', async ({ page }) => {
  await page.addInitScript(() => {
    window.__pickFolder = '/projects/new-app'
  })
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.sidebar.addProject }).click()
  await expect(page.getByText(en.toast.projectAdded)).toBeVisible()
  await expect(page.getByText('new-app').first()).toBeVisible()
})

test('a tab moves to a split on the right (spec 3.11)', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.tabs.new }).click()
  await page.getByRole('menuitem', { name: en.panes.terminal, exact: true }).click()
  const strips = page.getByRole('tablist', { name: en.tabs.strip })
  await expect(strips).toHaveCount(1)
  await strips.getByRole('tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: en.tabs.moveToSplit }).click()
  await page.getByRole('menuitem', { name: en.tabs.right, exact: true }).click()
  await expect(strips).toHaveCount(2)
})
