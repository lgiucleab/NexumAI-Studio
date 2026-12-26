/** The agent's questions and "Add to chat" (Phase 4 §6.2.8). */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

/** Opens the app on the first chat, with `history` in it. */
async function open(page: Page, history: unknown[] = []) {
  await page.addInitScript((h) => {
    window.__history = h
  }, history)
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
}

test('a number key answers the question on screen', async ({ page }) => {
  const options = [
    { label: 'SQLite', description: 'One file, no server' },
    { label: 'Postgres', description: 'A server, many users' }
  ]
  await open(page, [
    { type: 'user_message', text: 'Add a store', attachments: [] },
    {
      type: 'permission_request',
      id: 'q1',
      tool: 'AskUserQuestion',
      input: {
        questions: [
          { question: 'Which database should I use?', header: 'DB', multiSelect: false, options }
        ]
      }
    }
  ])
  const card = page.getByRole('group', { name: 'Which database should I use?' })
  await expect(card).toBeVisible()
  await page.locator('[data-composer]').first().focus()
  await page.keyboard.press('2')
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__ipc.filter((c) => c.cmd === 'sessions_answer_question').map((c) => c.args)
      )
    )
    .toEqual([{ id: session.id, requestId: 'q1', answers: [['Postgres']] }])
})

test('a selection in a file or its preview lands in the composer as a quote', async ({ page }) => {
  await open(page)
  const composer = page.getByTestId('pane').locator('[data-composer]')
  await openTool(page, en.changes.files)
  await page.getByText('README.md').click()
  const doc = page.locator('.markdown-view')
  await doc.getByRole('heading', { name: 'demo-app' }).click({ clickCount: 3 })
  await page.getByRole('button', { name: en.chat.quote.add }).click()
  await expect(composer).toHaveValue('From `README.md`:\n> demo-app\n\n')
  await composer.fill('')
  // The chat came to the front; back to the file.
  await page.getByRole('tab', { name: 'README.md' }).click()
  await page.getByRole('radio', { name: en.changes.source }).click()
  const lines = page.locator('.monaco-editor .view-lines')
  await expect(lines).toContainText('# demo-app')
  await lines.locator('.view-line').first().click({ clickCount: 3 })
  await lines.locator('.view-line').first().click({ button: 'right' })
  // Monaco ignores a click made right as its menu opens.
  await page.getByRole('menuitem', { name: en.chat.quote.add }).click({ delay: 200 })
  await expect(composer).toHaveValue('From `README.md:1`:\n> # demo-app\n\n')
  expect(await page.evaluate(() => window.__ipc.some((c) => c.cmd === 'sessions_send'))).toBe(false)
})

test('unsent text is still there after a look at another tab', async ({ page }) => {
  await open(page)
  const composer = page.getByTestId('pane').locator('[data-composer]')
  await composer.fill('half a thought')
  await openTool(page, en.changes.files)
  await page.getByText('README.md').click()
  await expect(composer).toHaveCount(0)
  await page.getByRole('tab', { name: session.title }).click()
  await expect(composer).toHaveValue('half a thought')
})
