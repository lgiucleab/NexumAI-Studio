/**
 * Viewers in a real browser (spec step 2.14): Mermaid diagrams drawn by pele and sanitized by
 * DOMPurify.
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

