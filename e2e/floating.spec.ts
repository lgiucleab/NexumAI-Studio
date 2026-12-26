// The floating terminal (spec 6.3.3) in the real page: its shortcut, its status bar button,
// its tabs, and that it can be moved and remembers its place.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.use({ viewport: { width: 1280, height: 760 } })

test('it opens over any screen, keeps its terminals while hidden, and moves', async ({ page }) => {
  await page.goto('/e2e/index.html')
  const button = page.getByRole('button', { name: en.floating.open })
  await button.click()
  const panel = page.getByRole('region', { name: en.floating.title })
  await expect(panel.locator('.xterm-helper-textarea')).toBeFocused()

  // The Desktop Chrome device reports Windows, so the shortcut is Ctrl on every host.
  await page.keyboard.press('Control+Alt+a')
  await expect(panel).toBeHidden()
  await page.keyboard.press('Control+Alt+a')
  await expect(panel.getByRole('tab')).toHaveCount(1)
  await panel.getByRole('button', { name: en.floating.add }).click()
  await expect(panel.getByRole('tab')).toHaveCount(2)
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/floating.png` })
  }

  const before = (await panel.boundingBox())!
  const bar = panel.getByTestId('floating-bar')
  const box = (await bar.boundingBox())!
  const x = box.x + box.width / 2
  await page.mouse.move(x, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(x - 100, box.y - 30, { steps: 4 })
  await page.mouse.up()
  const moved = (await panel.boundingBox())!
  expect(moved.x).toBe(before.x - 100)
  expect(moved.y).toBe(before.y - 40)

  await panel.getByRole('button', { name: en.floating.maximize }).click()
  expect((await panel.boundingBox())!.width).toBe(1256)
  await panel.getByRole('button', { name: en.floating.restore }).click()
  expect(await panel.boundingBox()).toEqual(moved)

  // Its place is kept for the next start.
  await page.reload()
  await button.click()
  expect(await panel.boundingBox()).toEqual(moved)
})
