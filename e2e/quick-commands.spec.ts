// Quick commands (spec 6.3.4) in the real page: the tab bar's menu, adding one, and running one
// of every project in a new terminal tab.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test.use({ viewport: { width: 1280, height: 760 } })

test('add an agent prompt, then run a command in its own tab', async ({ page }) => {
  await page.goto('/e2e/index.html?quick')
  await page.getByText(session.title).first().click()
  const button = page.getByRole('button', { name: en.quick.title })
  await button.click()
  await expect(page.getByRole('option')).toHaveCount(2)
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/quick-menu.png` })
  }
  await page.getByText(en.quick.add).click()
  await page.getByRole('radio', { name: en.quick.agentPrompt }).click()
  await page.getByLabel(en.quick.name).fill('Review')
  await page.getByLabel(en.quick.prompt).fill('Review the uncommitted changes.')
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/quick-dialog.png` })
  }
  await page.getByRole('button', { name: en.quick.save }).click()
  await button.click()
  await expect(page.getByRole('option')).toHaveCount(3)
  await page.getByRole('option', { name: /Pull and prune/ }).click()
  await expect(page.getByRole('tab', { name: 'Pull and prune' })).toBeVisible()
})

test("a terminal's right-click menu types a command there, more than once", async ({ page }) => {
  await page.goto('/e2e/index.html?quick')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.quick.title }).click()
  await page.getByRole('option', { name: /Pull and prune/ }).click()
  const terminal = page.locator('.xterm').first()
  await expect(terminal).toBeVisible()
  for (let i = 0; i < 3; i++) {
    await terminal.click({ button: 'right' })
    await page.getByRole('menuitem', { name: en.quick.title }).click()
    const start = page.getByRole('menuitem', { name: 'Start the app' })
    await expect(start).toBeVisible()
    if (i === 0 && process.env.SHOT) {
      await page.screenshot({ path: `${process.env.SHOT}/quick-sub.png` })
    }
    await start.click()
    await expect(start).toBeHidden()
  }
})
