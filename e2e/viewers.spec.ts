/**
 * Viewers in a real browser (spec step 2.14): Mermaid diagrams drawn by pele and sanitized by
 * DOMPurify, PDFs drawn by pdf.js with its worker and assets bundled, and HEIC/TIFF conversion.
 */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test('a mermaid block in a reply is drawn as a diagram that expands', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Draw it', attachments: [] },
      {
        type: 'text_delta',
        text: '```mermaid\nflowchart LR\n  A[Request] --> B{Cache hit}\n  B --> C[Reply]\n```'
      },
      {
        type: 'turn_end',
        cost_usd: null,
        is_error: false,
        duration_ms: 3000,
        context_tokens: null,
        context_window: null
      }
    ]
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  const diagram = page.locator('.mermaid-block > svg.pele')
  await expect(diagram).toBeVisible()
  await expect(diagram).toContainText('Cache hit')
  // Themed through Nexum's tokens, not pele's white default.
  const surface = await diagram.evaluate((svg) =>
    getComputedStyle(svg).getPropertyValue('--pele-surface').trim()
  )
  expect(surface).not.toBe('')
  await diagram.hover()
  await page.getByRole('button', { name: en.diagrams.expand }).click()
  const dialog = page.getByRole('dialog', { name: en.diagrams.title })
  await expect(dialog.locator('img[src^="data:image/svg+xml"]')).toBeVisible()
  await dialog.getByRole('button', { name: en.diagrams.zoomIn }).click()
  await expect(dialog.getByText('150%')).toBeVisible()
  expect(errors).toEqual([])
})

test('a PDF opens in the viewer: drawn offline, zoomable, searchable', async ({ page }) => {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol.startsWith('http')) {
      external.push(r.url())
    }
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.changes.newTab }).click()
  await page.getByRole('menuitem', { name: en.changes.files }).click()
  await page.getByRole('button', { name: 'docs', exact: true }).click()
  await page.getByText('spec.pdf').click()
  const pageView = page.locator('.pdfViewer .page').first()
  await expect(pageView.locator('canvas')).toBeVisible()
  await expect(pageView.locator('.textLayer')).toContainText('Every request first asks the cache')
  await expect(page.getByText(en.pdf.preview)).toBeVisible()
  const percent = page.getByTestId('pdf-zoom')
  const before = await percent.textContent()
  await page.getByRole('button', { name: en.pdf.zoomIn }).click()
  await expect(percent).not.toHaveText(before ?? '')
  await page.getByRole('button', { name: en.pdf.find }).click()
  await page.getByPlaceholder(en.pdf.findPlaceholder).fill('cache')
  await expect(page.getByText('1 of 2')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByText('2 of 2')).toBeVisible()
  await expect(pageView.locator('.highlight').first()).toBeAttached()
  // A load the viewer replaced (StrictMode, a re-read) must not end in an error over the PDF.
  await page.waitForTimeout(300)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

/** A 4x4 uncompressed RGB TIFF: its header and one directory, then 16 red pixels. */
const TIFF = [
  [73, 73, 42, 0, 8, 0, 0, 0, 9, 0],
  [0, 1, 3, 0, 1, 0, 0, 0, 4, 0, 0, 0, 1, 1, 3, 0, 1, 0, 0, 0, 4, 0, 0, 0],
  [2, 1, 3, 0, 1, 0, 0, 0, 8, 0, 0, 0, 3, 1, 3, 0, 1, 0, 0, 0, 1, 0, 0, 0],
  [6, 1, 3, 0, 1, 0, 0, 0, 2, 0, 0, 0, 17, 1, 4, 0, 1, 0, 0, 0, 122, 0, 0, 0],
  [21, 1, 3, 0, 1, 0, 0, 0, 3, 0, 0, 0, 22, 1, 3, 0, 1, 0, 0, 0, 4, 0, 0, 0],
  [23, 1, 4, 0, 1, 0, 0, 0, 48, 0, 0, 0, 0, 0, 0, 0],
  Array.from({ length: 16 }, () => [200, 60, 40]).flat()
].flat()

test('a pasted TIFF is converted to a JPEG in a worker before it attaches', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  const box = page.getByPlaceholder(en.chat.placeholder)
  await box.evaluate((el, bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], 'scan.tiff', { type: 'image/tiff' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }))
  }, TIFF)
  // The dev server compiles the worker on first use, which can take a few seconds.
  await expect(page.getByRole('button', { name: 'Remove scan.jpg' })).toBeVisible({
    timeout: 20_000
  })
  // What was staged is a JPEG (FF D8 FF), decoded and encoded by the worker.
  const head = await page.evaluate(() => {
    const call = window.__ipc.find((c) => c.cmd === 'attachments_stage')
    return call ? Array.from((call.args as unknown as Uint8Array).slice(0, 3)) : []
  })
  expect(head).toEqual([0xff, 0xd8, 0xff])
  expect(errors).toEqual([])
})
