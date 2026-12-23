/** The ports of a connected SSH host, in the status bar's Ports list (Phase 4 §6.8.7). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import type { HostRow } from '../src/lib/api'
import { session } from './fixtures/data'

const P = en.ssh.ports
const HOST = '0198c5a2-7c1e-7000-8000-000000000001'
const row = (id: string, name: string, state: HostRow['state']): HostRow => ({
  host: { id, host: name, name, inUse: true },
  address: `me@${name}`,
  through: null,
  state,
  helper: state === 'on' ? 'on' : null,
  running: 0,
  machine: null,
  error: null
})

test.use({ viewport: { width: 1280, height: 760 } })

test('a port of a host is opened here, shown in the browser and closed again', async ({ page }) => {
  await page.addInitScript(
    (h) => void (window.__hosts = h),
    [row(HOST, 'build-box', 'on'), row('gone', 'gpu-1', 'lost')]
  )
  await page.goto('/e2e/index.html')
  await expect(page.getByText(session.title).first()).toBeVisible()
  const list = page.getByRole('button', { name: /^Ports, / })
  await list.click()
  const ports = page.getByRole('region', { name: P.title.replace('{{name}}', 'build-box') })
  await expect(ports.getByText('postgres')).toBeVisible()
  // One that is away has nothing to show.
  await expect(page.getByText('gpu-1')).toHaveCount(0)
  await ports.getByRole('button', { name: P.forwardPort.replace('{{port}}', '5173') }).click()
  await expect(ports.getByRole('button', { name: 'localhost:5173' })).toBeVisible()

  // One that nothing listens on yet, under a number of its own.
  await ports.getByRole('button', { name: P.add, exact: true }).click()
  await ports.getByLabel(P.thereLabel.replace('{{name}}', 'build-box')).fill('8080')
  await ports.getByLabel(P.hereLabel).fill('22')
  await ports.getByRole('button', { name: P.forward, exact: true }).last().click()
  await expect(ports.getByText(en.errors.ssh.port)).toBeVisible()
  await ports.getByLabel(P.hereLabel).fill('9090')
  await page.screenshot({ path: 'test-results/host-ports.png', animations: 'disabled' })
  await ports.getByLabel(P.hereLabel).press('Enter')
  await expect(ports.getByRole('button', { name: 'localhost:9090' })).toBeVisible()
  await expect(ports.getByLabel(P.hereLabel)).toHaveCount(0)
  await ports.getByRole('button', { name: P.stopPort.replace('{{port}}', '8080') }).click()
  await expect(ports.getByRole('button', { name: 'localhost:9090' })).toHaveCount(0)

  await ports.getByRole('button', { name: 'localhost:5173' }).click()
  await expect(ports).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: en.browser.address })).toHaveValue(
    /localhost:5173/
  )
})
