/** Signing in to Claude: the browser does it while a small window waits, and closes by itself. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.accounts

test('Claude signs in through the browser, after a second try', async ({ page }) => {
  await page.addInitScript(() => {
    window.__signIns = [false, true]
    window.__clientCheck = { installed: true, method: null, node: 'ok', commands: [] }
  })
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.accounts, { exact: true }).first().click()
  const row = page.getByRole('list', { name: en.settings.sections.accounts })
  await row.getByRole('button', { name: T.signInHere }).first().click()

  await expect(page.getByText(T.signInWaiting)).toBeVisible()
  await page.screenshot({ path: 'test-results/sign-in-waiting.png', animations: 'disabled' })
  await expect(page.getByText(T.signInFailed)).toBeVisible()
  await page.screenshot({ path: 'test-results/sign-in-failed.png', animations: 'disabled' })
  await page.getByRole('button', { name: T.signInRetry }).click()

  await expect(page.getByText(en.toast.signedIn.replace('{{client}}', 'Claude'))).toBeVisible()
  await expect(page.getByText(T.signInWaiting)).toBeHidden()
  // Strict mode mounts twice, yet the browser opened once per try.
  const asked = await page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'accounts_sign_in'))
  expect(asked).toHaveLength(2)
})
