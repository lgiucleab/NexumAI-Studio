/** Cloud machines made by the user's own scripts (Phase 4 §6.8.9). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const M = en.ssh.machines
const SCRIPT = '# create\n./scripts/vm-up.sh\n\n# destroy\n./scripts/vm-down.sh'

test.use({ viewport: { width: 1280, height: 760 } })

test('a machine is made after a yes, is a host, and is destroyed again', async ({ page }) => {
  await page.addInitScript((script) => {
    window.__loginChanged = true
    window.__machines = [
      {
        name: 'sandbox',
        plan: { script, fileScript: script, hash: 'abc' },
        trusted: false,
        changed: false,
        fileName: 'nexum.yaml'
      }
    ]
  }, SCRIPT)
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.sidebar.newSession, exact: true }).click()
  const open = page.getByRole('button', {
    name: en.ssh.runOnNow.replace('{{name}}', en.ssh.here)
  })
  await open.click()
  const machines = page.getByRole('region', { name: M.title })
  await expect(machines.getByText(M.experimental)).toBeVisible()
  await page.screenshot({ path: 'test-results/machines.png', animations: 'disabled' })
  const create = machines.getByRole('button', { name: M.create })
  await create.click()

  // The scripts are shown first; a no runs nothing.
  const ask = page.getByRole('dialog')
  await expect(ask.locator('pre')).toHaveText(SCRIPT)
  await page.screenshot({ path: 'test-results/machines-ask.png', animations: 'disabled' })
  await ask.getByRole('button', { name: en.hooks.trust.skip }).click()
  expect(await page.evaluate(() => window.__ipc.some((c) => c.cmd === 'machine_create'))).toBe(
    false
  )

  // One that fails says what the script said.
  await open.click()
  await create.click()
  await ask.getByRole('button', { name: en.hooks.trust.once }).click()
  await open.click()
  await expect(machines.getByRole('status')).toHaveText(M.creating)
  await page.evaluate(() => window.__machineMade!('no credit left'))
  await expect(page.getByText('no credit left')).toBeVisible()
  await expect(create).toBeVisible()

  // One that is stopped ends without an error.
  await create.click()
  await ask.getByRole('button', { name: en.hooks.trust.once }).click()
  await open.click()
  await machines.getByRole('button', { name: M.stop.replace('{{name}}', 'sandbox') }).click()
  await create.click()
  await ask.getByRole('button', { name: en.hooks.trust.once }).click()
  await page.waitForFunction(() => window.__machineMade)
  await page.evaluate(() => window.__machineMade!())

  // It is new here as any host is: its key is asked about.
  const key = page.getByRole('alertdialog')
  await key.getByRole('button', { name: en.ssh.trustYes }).click()
  await page.getByRole('dialog').getByRole('button', { name: en.ssh.notNow }).click()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.ssh, { exact: true }).click()
  const row = page.getByRole('listitem', { name: 'sandbox' })
  await row.getByRole('button', { name: en.ssh.manage.replace('{{name}}', 'sandbox') }).click()
  await page.getByRole('menuitem', { name: M.destroy }).click()
  await expect(key).toContainText(M.destroyBody)
  await key.getByRole('button', { name: M.destroyYes }).click()
  await expect(row).toHaveCount(0)
})
