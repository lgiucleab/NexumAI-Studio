/** A chat whose SSH host is not reachable (Phase 4 §6.8.6): what it says, and what waits. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import type { HostRow } from '../src/lib/api'
import { session } from './fixtures/data'

const HOST = '0198c5a2-7c1e-7000-8000-000000000001'
const A = en.ssh.away
const host: HostRow = {
  host: { id: HOST, host: 'gpu-1', name: 'gpu-1', inUse: true },
  address: 'me@gpu-1',
  through: null,
  state: 'on',
  helper: 'on',
  running: 1,
  machine: null,
  error: null
}
const chat = {
  ...session,
  id: 'there',
  title: 'New index',
  status: 'running' as const,
  worktreePath: `/nexum-ssh/${HOST}/home/me/.nexum/worktrees/1`
}

test.use({ viewport: { width: 1280, height: 760 } })

test('a message written while the host is away is sent when it is back', async ({ page }) => {
  await page.addInitScript(
    ([h, s]) => {
      window.__hosts = [h as HostRow]
      window.__sessions = [s as typeof session]
    },
    [host, chat]
  )
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^New index/ })
    .click()
  const bar = page.getByText(A.lost.replace('{{name}}', 'gpu-1'))
  await expect(page.locator('[data-composer]')).toBeVisible()
  await expect(bar).toHaveCount(0)

  await page.evaluate((id) => window.__changeHost(id, { state: 'lost', helper: null }), HOST)
  await expect(bar).toBeVisible()
  await expect(page.getByText(A.works)).toBeVisible()
  await expect(page.getByText(A.missed)).toBeVisible()
  const box = page.getByPlaceholder(A.placeholder)
  await box.fill('Then add a test')
  // Even what usually goes into the running turn waits.
  await box.press('ControlOrMeta+Enter')
  const queue = page.getByRole('region', { name: en.followUps.list })
  await expect(queue.getByText('Then add a test')).toBeVisible()
  await expect(queue.getByRole('button', { name: en.followUps.steer, exact: true })).toBeDisabled()
  await page.screenshot({ path: 'test-results/away.png', animations: 'disabled' })

  await page.getByRole('button', { name: A.tryNow }).click()
  await expect(bar).toHaveCount(0)
  await expect(page.getByText(A.missed)).toHaveCount(0)
  await expect(queue.getByRole('button', { name: en.followUps.steer, exact: true })).toBeEnabled()
  await expect(page.getByPlaceholder(en.followUps.placeholder)).toBeVisible()
})
