// Contextual tours (spec 4.6) in the real page: a first-run install meets the rail tour beside the
// rail, steps through it, and never sees it again after a reload.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.use({ viewport: { width: 1280, height: 760 } })

test('a first-run install gets the rail tour once', async ({ page }) => {
  // First run: the eligibility decision already made, as the first boot with no projects makes it.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('booted')) {
      sessionStorage.setItem('booted', '1')
      localStorage.setItem('nexum.toursEligible', '1')
    }
  })
  await page.goto('/e2e/index.html')
  const r = en.tours.rail
  const tour = page.getByRole('dialog', { name: r.workspaces.title })
  await expect(tour).toBeVisible()
  // Beside the rail's Workspaces button, not over it.
  const button = await page.locator('[data-rail-item="work"]').boundingBox()
  const panel = await tour.boundingBox()
  expect(panel!.x).toBeGreaterThan(button!.x + button!.width)
  await page.screenshot({ path: '/private/tmp/claude-501/s/451445878066/scratchpad/peek-tour.png' })
  await tour.getByRole('button', { name: en.tours.next }).click()
  await expect(page.getByRole('dialog', { name: r.pages.title })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('button', { name: en.profileMenu.open })).toBeVisible()
  await page.waitForTimeout(1200)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})
