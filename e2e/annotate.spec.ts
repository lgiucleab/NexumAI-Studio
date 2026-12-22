/** Notes on a picture and on a video's frame before sending (Phase 4 §6.2.9). */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const T = en.chat.annotate

/** Drops a file made in the page by `make` on the composer. */
async function drop(page: Page, make: 'png' | 'webm') {
  const files = await page.evaluateHandle(async (kind) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 200 })
    const c = canvas.getContext('2d')!
    const paint = (colour: string) => {
      c.fillStyle = colour
      c.fillRect(0, 0, 400, 200)
    }
    paint('#335')
    let blob: Blob
    if (kind === 'png') {
      blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!)))
    } else {
      const rec = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm' })
      const parts: Blob[] = []
      rec.ondataavailable = (e) => parts.push(e.data)
      const stopped = new Promise((done) => (rec.onstop = done))
      rec.start()
      for (let i = 0; i < 8; i++) {
        paint(i % 2 ? '#a33' : '#3a3')
        await new Promise((done) => setTimeout(done, 60))
      }
      rec.stop()
      await stopped
      blob = new Blob(parts, { type: 'video/webm' })
    }
    const dt = new DataTransfer()
    dt.items.add(new File([blob], `login.${kind}`, { type: blob.type }))
    return dt
  }, make)
  await page.locator('[data-composer-box]').dispatchEvent('drop', { dataTransfer: files })
}

test.beforeEach(async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
})

test('pins and boxes on a picture reach the message, drawn in and as text', async ({ page }) => {
  await drop(page, 'png')
  await page.getByRole('button', { name: T.open.replace('{{name}}', 'login.png') }).click()
  const picture = page.getByRole('dialog').getByRole('group', { name: 'login.png' })
  await picture.click({ position: { x: 60, y: 40 } })
  await page.keyboard.type('Make this title smaller')
  await page.getByRole('button', { name: T.box, exact: true }).click()
  const at = (await picture.boundingBox())!
  await page.mouse.move(at.x + 200, at.y + 80)
  await page.mouse.down()
  await page.mouse.move(at.x + 320, at.y + 140, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.type('This button is cut off')
  await page.getByRole('button', { name: T.add }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-composer]')).toHaveValue(
    'Notes on `login-notes.png`:\n1. Make this title smaller\n2. This button is cut off\n'
  )
  // The marked picture took the plain one's place, and holds the pin.
  const chip = page.getByAltText('login-notes.png')
  await expect(chip).toBeVisible()
  await expect(page.getByAltText('login.png')).toHaveCount(0)
  const pixel = await chip.evaluate((img: HTMLImageElement) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 200 })
    const c = canvas.getContext('2d')!
    c.drawImage(img, 0, 0)
    return [...c.getImageData(53, 40, 1, 1).data]
  })
  expect(pixel).toEqual([45, 216, 211, 255])
})

test('a video opens to pick the frame to annotate', async ({ page }) => {
  await drop(page, 'webm')
  await page.getByRole('button', { name: T.take }).click()
  const picture = page.getByRole('dialog').getByRole('group', { name: 'login.webm' })
  await picture.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Flicker')
  await page.getByRole('button', { name: T.add }).click()
  await expect(page.locator('[data-composer]')).toHaveValue(
    'Notes on the frame at 0:00 of `login.webm`:\n1. Flicker\n'
  )
  await expect(page.getByAltText('login-notes.png')).toBeVisible()
})
