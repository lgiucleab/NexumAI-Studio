// Reduced motion and reduced transparency (spec 4.6): with the OS settings on, nothing animates
// for longer than an instant and no surface blurs what is behind it.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test.use({ viewport: { width: 1280, height: 760 } })

test('with reduced motion, menus open without animating', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await expect(page.getByRole('menu')).toBeVisible()
  // Every running animation (CSS or Web Animations) lasts at most a millisecond.
  const long = await page.evaluate(() =>
    document
      .getAnimations()
      .map((a) => Number(a.effect?.getComputedTiming().duration ?? 0))
      .filter((d) => d > 1)
  )
  expect(long).toEqual([])
})

test('with reduced transparency, nothing blurs what is behind it', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }]
  })
  await page.goto('/e2e/index.html')
  // The styles arrive with the app, so wait for it to boot.
  await expect(page.getByRole('button', { name: en.profileMenu.open })).toBeVisible()
  const blurred = await page.evaluate(() => {
    // The app's own glass surfaces (popovers, hover cards, selects, the PDF find bar).
    const probe = document.createElement('div')
    probe.className = 'backdrop-blur-2xl bg-background/95'
    document.body.append(probe)
    const style = getComputedStyle(probe)
    return { filter: style.backdropFilter, background: style.backgroundColor }
  })
  expect(blurred.filter).toBe('none')
  // Solid, not see-through: no alpha left in the colour.
  expect(blurred.background).not.toMatch(/rgba\(.*,\s*0?\.\d+\)|\/\s*0?\.\d+\)/)
})
