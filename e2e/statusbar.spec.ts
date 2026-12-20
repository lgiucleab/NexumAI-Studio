// The status bar (Phase 3 item 3) in the real page: the right-click menu hides an item,
// and the keep-awake menu switches modes.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.use({ viewport: { width: 1280, height: 760 } })

test('right-click hides Ports; ☕ switches to Agent mode', async ({ page }) => {
  await page.goto('/e2e/index.html')
  const bar = page.getByRole('contentinfo', { name: en.statusBar.label })
  await expect(bar.getByRole('button', { name: /^Ports,/ })).toBeVisible()
  await bar.click({ button: 'right', position: { x: 700, y: 12 } })
  await page.getByRole('menuitemcheckbox', { name: en.statusBar.item.ports }).click()
  await page.keyboard.press('Escape')
  await expect(bar.getByRole('button', { name: /^Ports,/ })).toHaveCount(0)

  await bar.getByRole('button', { name: /Keep computer awake: Off/ }).click()
  await page
    .getByRole('menuitemradio', { name: new RegExp(`^${en.statusBar.awake.agent}`) })
    .click()
  await expect(bar.getByRole('button', { name: /Keep computer awake: Idle/ })).toBeVisible()
})
