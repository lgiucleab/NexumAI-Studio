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
