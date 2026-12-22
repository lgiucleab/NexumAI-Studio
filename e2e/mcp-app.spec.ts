/** An MCP App's page in the chat (Phase 4 §6.2.12): sealed, asked about, and restartable. */
import { expect, test, type Page } from '@playwright/test'

/** Opens a chat whose agent used a tool with a page. */
async function open(page: Page) {
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Draw it', attachments: [] },
      { type: 'tool_call', id: 't1', name: 'mcp__charts__draw', input: { days: 7 } },
      { type: 'tool_result', id: 't1', output: 'drawn', is_error: false },
      { type: 'text_delta', text: 'Here is the chart.' },
      { type: 'mcp_app', id: 't1', server: 'charts', file: 'a/b' },
      {
        type: 'turn_end',
        cost_usd: null,
        duration_ms: 1000,
        is_error: false,
        context_tokens: null,
        context_window: null
      }
    ]
  })
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  return page.frameLocator('iframe[title="charts app"]')
}

test('a page gets its result, no access, and runs a tool only when allowed', async ({ page }) => {
  const app = await open(page)
  await expect(app.locator('#given')).toHaveText('rows: 3')
  await expect(app.locator('#sealed')).toHaveText('sealed')
  await expect(page.locator('iframe')).toHaveCSS('height', '150px')
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/mcp-app.png` })
  }
  const run = app.getByRole('button', { name: 'Refresh' })
  const ask = page.getByRole('dialog', { name: 'Let the charts app run draw?' })
  const calls = () =>
    page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'sessions_mcp_app').map((c) => c.args))

  await run.click()
  await expect(ask.getByText('"days": 30')).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/mcp-app-ask.png` })
  }
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(app.locator('#given')).toHaveText('Declined by the user.')
  expect(await calls()).toEqual([])

  await run.click()
  await ask.getByRole('button', { name: 'Run' }).click()
  await expect(app.locator('#given')).toHaveText('fresh rows')
  expect(await calls()).toMatchObject([
    { server: 'charts', request: { type: 'call_tool', tool: 'draw', arguments: { days: 30 } } }
  ])
})

test('full screen keeps the page running; one that leaves is stopped', async ({ page }) => {
  const app = await open(page)
  await app.getByRole('button', { name: 'Refresh' }).click()
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(app.locator('#given')).toHaveText('fresh rows')
  await page.getByRole('button', { name: 'Full screen' }).click()
  const small = page.getByRole('button', { name: 'Exit full screen' })
  await expect(small).toBeVisible()
  // Not loaded again: what the page showed is still there.
  await expect(app.locator('#given')).toHaveText('fresh rows')
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/mcp-app-full.png` })
  }
  await page.keyboard.press('Escape')
  await expect(small).toBeHidden()
  await app.getByRole('button', { name: 'Leave' }).click()
  await expect(page.getByText('The charts app stopped')).toBeVisible()
  await page.getByRole('button', { name: 'Show app' }).click()
  await expect(app.locator('#given')).toHaveText('rows: 3')
})
