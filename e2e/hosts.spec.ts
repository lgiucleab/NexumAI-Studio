/** SSH hosts in a real browser (Phase 4 §6.8.2): adding, the first-time question, removing. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.ssh

test('a host of the SSH config is added, trusted once and connected', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.ssh, { exact: true }).click()
  await expect(page.getByText(T.empty)).toBeVisible()

  await page.getByRole('button', { name: T.addHost }).click()
  const dialog = page.getByRole('dialog', { name: T.addHost })
  await expect(dialog.getByRole('button', { name: T.addYes, exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'web' }).click()
  await expect(dialog.getByRole('textbox', { name: T.name, exact: true })).toHaveValue('web')
  await page.screenshot({ path: 'test-results/ssh-add.png' })
  await dialog.getByRole('button', { name: T.addYes, exact: true }).click()

  const question = page.getByRole('alertdialog')
  await expect(question).toContainText('SHA256:k3Vx')
  await page.screenshot({ path: 'test-results/ssh-trust.png' })
  await question.getByRole('button', { name: T.trustYes }).click()
  const web = page.getByRole('listitem', { name: 'web' })
  await expect(web.getByRole('status')).toHaveText(T.state.on)

  // One that can't be reached says why, in its row.
  await page.getByRole('button', { name: T.addHost }).click()
  await expect(dialog.getByRole('button', { name: 'web' })).toBeDisabled()
  await dialog.getByRole('textbox', { name: T.typeIt }).fill('down')
  await dialog.getByRole('button', { name: T.addYes, exact: true }).click()
  const down = page.getByRole('listitem', { name: 'down' })
  await expect(down.getByRole('alert')).toHaveText(en.errors.ssh.refused)
  await expect(question).toBeHidden()
  await page.screenshot({ path: 'test-results/ssh-hosts.png' })

  await web.getByRole('button', { name: T.manage.replace('{{name}}', 'web') }).click()
  await page.getByRole('menuitem', { name: T.disconnect }).click()
  await expect(web.getByRole('status')).toHaveText(T.state.off)
  await web.getByRole('button', { name: T.manage.replace('{{name}}', 'web') }).click()
  await page.getByRole('menuitem', { name: en.common.remove }).click()
  await question.getByRole('button', { name: en.common.remove }).click()
  await expect(web).toBeHidden()
})
