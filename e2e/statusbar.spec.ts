// The status bar (Phase 3 item 3) in the real page: the right-click menu hides an item,
// and the keep-awake menu switches modes.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import type { Port } from '../src/lib/api'

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** What this computer's ports scan finds. */
    __ports?: Port[]
  }
}

test.use({ viewport: { width: 1280, height: 760 } })

test('right-click hides the servers; keep-awake switches modes', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('nexum.keepAwake', JSON.stringify({ mode: 'on', screen: false }))
    window.__ports = [
      {
        id: 'web',
        port: 5173,
        pid: 1,
        process: 'node',
        url: 'http://localhost:5173',
        owner: { projectId: 'p1', label: 'demo-app' }
      }
    ]
  })
  await page.goto('/e2e/index.html')
  const bar = page.getByRole('contentinfo', { name: en.statusBar.label })
  await expect(bar.getByRole('button', { name: /^Ports,/ })).toBeVisible()
  await bar.click({ button: 'right', position: { x: 700, y: 12 } })
  await page.getByRole('menuitemcheckbox', { name: en.statusBar.item.ports }).click()
  await page.keyboard.press('Escape')
  await expect(bar.getByRole('button', { name: /^Ports,/ })).toHaveCount(0)

  await bar.getByRole('button', { name: /Keep computer awake: On/ }).click()
  await page
    .getByRole('menuitemradio', { name: new RegExp(`^${en.statusBar.awake.agent}`) })
    .click()
  await expect(bar.getByRole('button', { name: /Keep computer awake: Idle/ })).toBeVisible()
})
