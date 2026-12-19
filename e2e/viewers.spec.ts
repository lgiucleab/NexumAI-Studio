/**
 * Viewers in a real browser (spec step 2.14): Mermaid diagrams drawn by pele and sanitized by
 * DOMPurify, and PDFs drawn by pdf.js with its worker and assets bundled.
 */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test('a mermaid block in a reply is drawn as a diagram that expands', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Draw it' },
      {
        type: 'text_delta',
        text: '```mermaid\nflowchart LR\n  A[Request] --> B{Cache hit}\n  B --> C[Reply]\n```'
      },
      { type: 'turn_end', cost_usd: null, is_error: false, duration_ms: 3000 }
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

