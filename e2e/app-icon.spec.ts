/** The app's icon (Phase 4 §6.9.7): three pictures in Settings, the choice reaches the system. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

test('picking an icon changes the one in the Dock and stays picked', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.appearance, { exact: true }).click()
  const icons = page.getByRole('radiogroup', { name: en.settings.appIcon.title })
  const mono = icons.getByRole('radio', { name: en.settings.appIcon.mono })
  await mono.click()
  await expect(mono).toBeChecked()
  const sent = await page.evaluate(
    () => window.__ipc.findLast((i) => i.cmd === 'app_set_icon')?.args
  )
  expect(sent).toEqual({ icon: 'mono' })
  await page.screenshot({ path: 'test-results/app-icon.png', animations: 'disabled' })
})
