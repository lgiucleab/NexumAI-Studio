/** Design Mode's rows around a page: a note, a drawing, and handing both to a new chat. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

const T = en.browser.design

test('a note and a drawing go into the message box of a new chat', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.tabs.new }).first().click()
  await page.getByRole('menuitem', { name: en.changes.browser }).click()
  await page.getByRole('textbox', { name: en.browser.address }).fill('https://example.com/pricing')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: T.title }).click()

  await page.evaluate(() => {
    const rect = { x: 300, y: 200, width: 120, height: 40 }
    window.__picked = {
      seq: 1,
      elements: [
        {
          tag: 'button',
          selector: 'button.buy',
          name: 'Start trial',
          text: 'Start trial',
          html: '<button class="buy">Start trial</button>',
          components: '<Pricing>',
          source: 'src/pages/Pricing.tsx:42',
          styles: [],
          nearby: [],
          rect
        }
      ]
    }
  })
  const box = page.getByRole('textbox', { name: T.what })
  await expect(box).toBeFocused()
  await box.fill('Make this the full width of the card')
  await test.info().attach('annotate', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: T.add, exact: true }).click()
  await expect(page.getByRole('button', { name: T.notes.replace('{{n}}', '1') })).toBeVisible()

  await page.getByRole('radio', { name: T.draw }).click()
  const picture = page.getByLabel(T.picture)
  await page.getByRole('radio', { name: T.arrow }).click()
  const at = (await picture.boundingBox())!
  // All of the picture is in view, in its own proportions.
  expect(at.width / at.height).toBeCloseTo(1.6, 1)
  const drag = async (x0: number, y0: number, x1: number, y1: number) => {
    await page.mouse.move(at.x + x0, at.y + y0)
    await page.mouse.down()
    await page.mouse.move(at.x + x1, at.y + y1, { steps: 4 })
    await page.mouse.up()
  }
  await drag(40, 40, 160, 100)
  await page.getByRole('radio', { name: T.text, exact: true }).click()
  await picture.click({ position: { x: 170, y: 100 } })
  await page.keyboard.type('Too small')
  await page.keyboard.press('Enter')
  /** How many pixels of the picture are drawn on. */
  const ink = () =>
    picture.evaluate((c: HTMLCanvasElement) => {
      const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
      return data.filter((v, i) => i % 4 === 1 && v < 128).length
    })
  const both = await ink()
  expect(both).toBeGreaterThan(500)
  await test.info().attach('draw', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('radio', { name: T.box, exact: true }).click()
  await drag(200, 150, 260, 200)
  expect(await ink()).toBeGreaterThan(both)
  await page.getByRole('button', { name: T.undo }).click()
  expect(await ink()).toBe(both)

  await page.getByRole('button', { name: T.send, exact: true }).click()
  await test.info().attach('send', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('menuitem', { name: T.toNew }).click()
  const composer = page.locator('[data-composer-box]')
  await expect(composer.locator('textarea')).toHaveValue(
    /## Design feedback: \/pricing[\s\S]*Make this the full width of the card[\s\S]*page-drawing\.png/
  )
  // The drawing and the note's picture.
  await expect(composer.getByRole('button', { name: /^Remove/ })).toHaveCount(2)
})
