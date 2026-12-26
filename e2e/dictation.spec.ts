/** Dictation (Phase 4 §6.2.14) with a fake microphone: the real worklet, recording and composer. */
import { expect, test, type Page } from '@playwright/test'

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  }
})

/** Opens a chat, with the given speech models on this computer. */
async function open(page: Page, here: string[]) {
  await page.addInitScript((ids) => {
    window.__speechHere = ids
  }, here)
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
}

/** The pieces of speech sent to the model. */
const pieces = (page: Page) =>
  page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'speech_transcribe').map((c) => c.args))

test('press to start and stop: the words land at the caret', async ({ page }) => {
  await open(page, ['parakeet-v3'])
  const box = page.locator('textarea[data-composer]')
  await box.fill('Add a limit')
  const mic = page.getByRole('button', { name: /^Dictate/ })
  await mic.click()
  await expect(page.getByRole('timer')).toHaveText('0:01')
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/dictation.png` })
  }
  await page.getByRole('button', { name: 'Stop and add the words' }).click()
  await expect(box).toHaveValue('Add a limit of five tries per minute.')
  await expect(page.getByRole('timer')).toHaveCount(0)
  const [piece] = (await pieces(page)) as { id: string; rate: number; audio: string }[]
  expect(piece.id).toBe('parakeet-v3')
  // More than a second of real sound: 16-bit samples in base64.
  expect((piece.audio.length * 3) / 4 / 2 / piece.rate).toBeGreaterThan(1)
  expect(atob(piece.audio)).toMatch(/[^\0]/)
})

test('hold to talk, discard, and Enter waits for the words', async ({ page }) => {
  await open(page, ['whisper-tiny'])
  const box = page.locator('textarea[data-composer]')
  const mic = page.getByRole('button', { name: /^Dictate/ })
  await mic.hover()
  await page.mouse.down()
  await expect(page.getByRole('timer')).toHaveText('0:01')
  await page.mouse.up()
  await expect(box).toHaveValue('of five tries per minute.')

  await box.fill('')
  await mic.click()
  await expect(page.getByRole('timer')).toHaveText('0:01')
  await page.getByRole('button', { name: 'Discard the recording' }).click()
  await expect(page.getByRole('timer')).toHaveCount(0)
  await expect(box).toHaveValue('')
  expect(await pieces(page)).toHaveLength(1)

  await box.fill('A limit')
  await mic.click()
  await expect(page.getByRole('timer')).toHaveText('0:01')
  await box.press('Enter')
  await expect(box).toHaveValue('')
  const sent = await page.evaluate(() =>
    window.__ipc.filter((c) => c.cmd === 'sessions_send').map((c) => c.args)
  )
  expect(sent).toHaveLength(1)
  expect(JSON.stringify(sent)).toContain('A limit of five tries per minute.')
})

test('without a model the button opens Settings, where one is downloaded', async ({ page }) => {
  await open(page, [])
  await page.getByRole('button', { name: 'Set up dictation' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const group = settings.locator('[data-setting=dictation]')
  await group.scrollIntoViewIfNeeded()
  await expect(group.getByText('25 languages, fast · about 670 MB')).toBeVisible()
  expect(await page.evaluate(() => window.__ipc.some((c) => c.cmd === 'speech_download'))).toBe(
    false
  )
  await group.getByRole('button', { name: 'Download Parakeet v3' }).click()
  await expect(group.getByText('In use')).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/speech-models.png` })
  }
})
