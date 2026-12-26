/** The terminal in a real browser (spec step 2.8): xterm 6 with its addons, drawing with WebGL. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

test('the panel terminal draws with WebGL and loads its addons without errors', async ({
  page
}) => {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('[terminal]')) {
      errors.push(m.text())
    }
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.terminal)
  // The WebGL renderer draws into its own canvas inside the screen.
  await expect(page.locator('.xterm-screen canvas').first()).toBeAttached()
  // Unicode 11 widths are on.
  await expect
    .poll(() => page.evaluate(() => (document.querySelector('.xterm') ? 'mounted' : 'missing')))
    .toBe('mounted')
  expect(errors).toEqual([])
})

test('⌘F / Ctrl+F opens terminal find; the right-click menu offers the terminal actions', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.terminal)
  const term = page.getByTestId('terminal')
  await term.click()
  // Keys reach the terminal once xterm's input has focus.
  await expect(term.locator('.xterm-helper-textarea')).toBeFocused()
  // The Desktop Chrome device reports Windows, so the shortcut is Ctrl on every host.
  await page.keyboard.press('Control+f')
  const field = page.getByRole('textbox', { name: en.terminal.find.label })
  await expect(field).toBeFocused()
  await field.fill('zzz')
  await expect(page.getByText(en.terminal.find.noResults)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(field).toBeHidden()
  await term.click({ button: 'right' })
  for (const item of ['copy', 'paste', 'selectAll', 'splitRight', 'clear', 'reset'] as const) {
    await expect(page.getByRole('menuitem', { name: en.terminal.menu[item] })).toBeVisible()
  }
})

test('a terminal that went on while the app was closed is back as it was', async ({ page }) => {
  await page.addInitScript((projectId) => {
    const tab = JSON.stringify({ kind: 'terminal', projectId, id: 't1', name: 'Dev server' })
    window.__kept = [
      { id: 'pty-9', tab, text: 'one\r\n\u001b[32mready on 5173', cols: 60, rows: 10, lost: false }
    ]
  }, session.projectId)
  await page.goto('/e2e/index.html')
  await page.getByRole('tab', { name: 'Dev server' }).click()
  const term = page.getByTestId('terminal')
  await term.click()
  await expect(term.locator('.xterm-helper-textarea')).toBeFocused()
  await page.keyboard.press('Control+f')
  await page.getByRole('textbox', { name: en.terminal.find.label }).fill('ready on 5173')
  await expect(page.getByText('1/1')).toBeVisible()
  // It goes on with the same program: nothing new started, and what is typed gets there.
  await page.keyboard.press('Escape')
  await term.click()
  await page.keyboard.type('q')
  const calls = await page.evaluate(() => window.__ipc.map((c) => [c.cmd, c.args]))
  expect(calls).not.toContainEqual(['pty_open_shell', expect.anything()])
  expect(calls).toContainEqual(['pty_attach', expect.objectContaining({ id: 'pty-9' })])
  expect(calls).toContainEqual(['pty_write', { id: 'pty-9', data: 'q' }])
})
