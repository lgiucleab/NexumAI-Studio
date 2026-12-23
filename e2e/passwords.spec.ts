/** Saved logins in a real browser (Phase 4 §6.6.8): the key, the offer to save, and Settings. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const T = en.browser.login
const S = en.settings.passwords

test('a login is picked with the key, and one that worked is offered for saving', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.tabs.new }).first().click()
  await page.getByRole('menuitem', { name: en.changes.browser }).click()
  await page.getByRole('textbox', { name: en.browser.address }).fill('https://example.com/login')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: T.title }).click()
  await expect(page.getByRole('button', { name: 'lucia-work' })).toBeVisible()
  await page.screenshot({ path: 'test-results/browser-logins.png' })
  await page.getByRole('button', { name: 'lucia', exact: true }).click()
  await expect(page.getByRole('button', { name: 'lucia-work' })).toBeHidden()

  // The backend says a login worked in this tab.
  await page.evaluate(async () => {
    const opened = window.__ipc.findLast((c) => c.cmd === 'browser_open')!
    const { project, tab } = opened.args as { project: string; tab: string }
    await (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> }
      }
    ).__TAURI_INTERNALS__.invoke('plugin:event|emit', {
      event: 'browser://login',
      payload: {
        origin: 'https://example.com',
        username: 'lucia',
        profile: 'default',
        update: false,
        project,
        tab
      }
    })
  })
  const dialog = page.getByRole('dialog', { name: T.save })
  await dialog.getByRole('button', { name: T.reveal }).click()
  await expect(dialog.getByRole('textbox', { name: T.password })).toHaveValue('correct horse')
  await page.screenshot({ path: 'test-results/browser-save-login.png' })
  await dialog.getByRole('button', { name: en.common.save }).click()
  await expect(dialog).toBeHidden()
})

test('Settings lists the logins, adds one and deletes one after asking', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  const settings = page.getByRole('dialog', { name: en.settings.title })
  await settings.getByRole('button', { name: en.settings.sections.passwords, exact: true }).click()
  await expect(settings.getByText('bank.com')).toBeVisible()
  await settings.getByRole('button', { name: S.add }).click()
  const dialog = page.getByRole('dialog', { name: S.addTitle })
  await dialog.getByRole('textbox', { name: S.site }).fill('https://github.com')
  await dialog.getByRole('textbox', { name: T.username }).fill('octo')
  await dialog.getByLabel(T.password).fill('pw')
  await page.screenshot({ path: 'test-results/passwords-add.png' })
  await dialog.getByRole('button', { name: en.common.save }).click()
  await expect(settings.getByText('github.com')).toBeVisible()
  await page.screenshot({ path: 'test-results/passwords.png' })
  await settings
    .getByRole('button', { name: S.deleteOf.replace('{{name}}', 'github.com · octo') })
    .click()
  await page.getByRole('alertdialog').getByRole('button', { name: en.common.delete }).click()
  await expect(settings.getByText('github.com')).toBeHidden()
})
