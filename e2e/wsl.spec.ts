/** The Linux distributions of a Windows computer as hosts (Phase 4 §6.8.8). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const S = en.ssh

test('a distribution is added, started only by that, and is a host from then on', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__wsl = [
      { name: 'Ubuntu', host: 'wsl:Ubuntu', running: true },
      { name: 'Debian', host: 'wsl:Debian', running: false }
    ]
  })
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.ssh, { exact: true }).click()
  const wsl = page.getByRole('region', { name: S.wsl.title })
  const debian = wsl.getByRole('listitem', { name: 'Debian' })
  await expect(debian.getByText(S.wsl.stopped)).toBeVisible()
  await expect(wsl.getByRole('listitem', { name: 'Ubuntu' }).getByText(S.wsl.running)).toBeVisible()
  await expect(wsl.getByText(S.wsl.note)).toBeVisible()
  await page.screenshot({ path: 'test-results/wsl.png', animations: 'disabled' })

  await debian.getByRole('button', { name: S.wsl.start }).click()
  // It needs the helper, as any host does; no key is asked about.
  const ask = page.getByRole('dialog')
  await expect(ask).toContainText('Debian')
  await ask.getByRole('button', { name: S.notNow }).click()
  await expect(debian.getByText(S.state.on)).toBeVisible()
  await expect(debian.getByRole('button', { name: S.wsl.start })).toHaveCount(0)
  // It is under WSL only, not among the SSH hosts too.
  await expect(page.getByText(S.empty)).toBeVisible()
})
