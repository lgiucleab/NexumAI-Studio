/** Sounds, muting and quiet computers for notifications (Phase 4 §6.9.1). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import type { HostRow } from '../src/lib/api'
import { session } from './fixtures/data'

const N = en.notify
const HOST: HostRow = {
  host: { id: 'h1', host: 'build-box', name: 'build-box', inUse: true },
  address: 'me@build-box',
  through: null,
  state: 'on',
  helper: 'on',
  running: 0,
  machine: null,
  error: null
}

test('each kind has its sound, and a chat can be muted', async ({ page }) => {
  await page.addInitScript((h) => void (window.__hosts = [h]), HOST)
  await page.goto('/e2e/index.html')
  const chat = page.getByRole('button', { name: session.title }).first()
  await chat.click({ button: 'right' })
  await page.getByRole('menuitem', { name: N.mute }).click()
  await expect(page.getByRole('img', { name: N.muted })).toBeVisible()

  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.notifications, { exact: true }).click()
  const soundOf = (sound: string) =>
    page.getByRole('button', {
      name: N.soundOf.replace('{{name}}', N.reply).replace('{{sound}}', sound)
    })
  const play = page.getByRole('button', { name: N.playOf.replace('{{name}}', N.reply) })
  await expect(play).toBeDisabled()
  await soundOf(N.sounds.system).click()
  await page.getByRole('menuitemradio', { name: N.sounds.chime }).click()
  await soundOf(N.sounds.chime).click()
  await expect(page.getByRole('menuitem', { name: N.chooseFile })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(play).toBeEnabled()
  const box = page.getByRole('switch', { name: 'build-box' })
  await expect(box).toBeChecked()
  await box.click()
  await expect(box).not.toBeChecked()
  await page.screenshot({ path: 'test-results/notifications.png', animations: 'disabled' })
})
