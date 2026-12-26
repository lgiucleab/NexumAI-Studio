/** The `/mcp` list above the composer (Phase 4 §6.2.12). */
import { expect, test } from '@playwright/test'

test('/mcp lists the servers and turns one off; Escape closes it', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  const box = page.getByRole('textbox', { name: /Ask anything/ })
  await box.fill('/mcp')
  await box.press('Enter')
  await box.press('Enter')
  const tray = page.getByRole('region', { name: 'MCP servers' })
  await expect(tray.getByRole('listitem')).toHaveCount(4)
  await expect(tray.getByText('Connected · Tools: 24')).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/mcp.png` })
  }
  await tray.getByRole('switch', { name: 'Use linear' }).click()
  const asked = await page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'sessions_mcp'))
  expect(asked.at(-1)?.args).toMatchObject({
    action: { type: 'toggle', server: 'linear', enabled: false }
  })
  await page.keyboard.press('Escape')
  await expect(tray).toBeHidden()
})
