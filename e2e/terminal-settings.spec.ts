// Settings → Terminal (spec 6.3.5) in the real page: import colors, use them, and see an open
// terminal change at once.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'
import { unfold } from './fixtures/settings'

const text = en.settings.terminal

test('imported colors reach a terminal that is already open', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.terminal)
  await expect(page.getByTestId('terminal')).toBeVisible()
  await page.getByRole('button', { name: en.appMenu.open }).click()
  await page.getByRole('menuitem', { name: en.appMenu.file }).click()
  await page.getByRole('menuitem', { name: en.appMenu.settings }).click()
  const nav = page.getByRole('navigation', { name: en.settings.title })
  await nav.getByRole('button', { name: en.settings.sections.appearance, exact: true }).click()
  await unfold(page, en.settings.more, text.colorsTitle)
  await page.getByRole('button', { name: text.importGhostty }).click()
  await page.getByRole('button', { name: text.addColors.replace('{{n}}', '1') }).click()
  await page.getByRole('radio', { name: /Catppuccin Mocha/ }).click()
  if (process.env.SHOT) {
    await page.waitForTimeout(400)
    await page.screenshot({ path: `${process.env.SHOT}/terminal-settings.png` })
  }
  await expect(page.getByTestId('terminal').locator('.xterm-scrollable-element')).toHaveCSS(
    'background-color',
    'rgb(30, 30, 46)'
  )
})
