/** Charts in replies (Phase 4 §6.2.12). */
import { expect, test } from '@playwright/test'

const chart = (c: unknown) => ['```chart', JSON.stringify(c), '```'].join('\n')
const text = [
  'The limit holds:',
  chart({
    type: 'bar',
    title: 'Requests per minute',
    x: ['9:00', '9:01', '9:02', '9:03'],
    series: [
      { name: 'Accepted', data: [30, 44, 60, 38] },
      { name: 'Refused', data: [0, 2, 21, 4] }
    ]
  }),
  chart({
    type: 'line',
    title: 'Response time',
    unit: 'ms',
    x: Array.from({ length: 24 }, (_, i) => `${i}:00`),
    series: [
      { name: 'p50', data: Array.from({ length: 24 }, (_, i) => 40 + ((i * 7) % 13)) },
      { name: 'p99', data: Array.from({ length: 24 }, (_, i) => 120 + ((i * 31) % 57)) }
    ]
  })
].join('\n\n')

test('a chart shows its values under the pointer, and its numbers when expanded', async ({
  page
}) => {
  await page.addInitScript(
    (h) => {
      window.__history = h
    },
    [
      { type: 'user_message', text: 'How is it going?', attachments: [] },
      { type: 'text_delta', text },
      {
        type: 'turn_end',
        cost_usd: null,
        duration_ms: 10,
        is_error: false,
        context_tokens: null,
        context_window: null
      }
    ]
  )
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Fix the login bug/ })
    .click()
  const bars = page.getByRole('figure').filter({ hasText: 'Requests per minute' })
  await bars.getByRole('img').hover()
  await expect(bars.getByText('44', { exact: true })).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/chart.png` })
  }
  await bars.getByRole('button', { name: 'Expand chart' }).click()
  await expect(page.getByRole('dialog').getByRole('row')).toHaveCount(5)
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/chart2.png` })
  }
})
