/** The work beside a chat: checklist, subagents and background tasks (Phase 4 §6.2.10). */
import { expect, test } from '@playwright/test'
import { session } from './fixtures/data'

const tool = (id: string, name: string, input: unknown) => ({ type: 'tool_call', id, name, input })
const inside = (event: unknown) => ({
  type: 'subagent',
  parent: 't1',
  model: 'claude-haiku-5-5',
  event
})

test('the checklist, the strip and a subagent’s own transcript', async ({ page }) => {
  await page.addInitScript(
    (h) => {
      window.__history = h
    },
    [
      { type: 'user_message', text: 'Limit the logins', attachments: [] },
      tool('l', 'TodoWrite', {
        todos: [
          { content: 'Read the login code', status: 'completed' },
          { content: 'Write the tests', status: 'in_progress' },
          { content: 'Update the README', status: 'pending' }
        ]
      }),
      tool('t1', 'Agent', {
        description: 'find every login call',
        subagent_type: 'Explore',
        prompt: 'Find each call of login()'
      }),
      { type: 'task_started', id: 'x', tool: 't1', kind: 'agent', title: 'find every login call' },
      inside({ type: 'text_delta', text: 'Found two callers.' }),
      { type: 'task_started', id: 's', tool: null, kind: 'shell', title: 'Dev server' }
    ]
  )
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()

  const progress = page.getByRole('region', { name: 'Progress' })
  await expect(progress).toContainText('2 to do')
  await expect(progress.getByText('Write the tests')).toBeVisible()
  await progress.getByRole('button').click()
  await expect(progress.getByText('Write the tests')).toBeHidden()

  const strip = page.getByRole('region', { name: 'Running in the background' })
  await expect(strip).toContainText('Agents: 1 · Shells: 1')
  await strip.getByRole('button').click()
  await expect(strip.getByText('Dev server')).toBeVisible()

  const main = page.locator('[data-chat-root]')
  await expect(main.getByText('Found two callers.')).toHaveCount(0)
  await main
    .getByRole('button', { name: /Explore: find every login call/ })
    .first()
    .click()
  await expect(main.getByText('Found two callers.')).toBeVisible()
  await main.getByRole('button', { name: 'Read its transcript' }).click()
  await expect(main.getByText('Find each call of login()')).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/agent.png` })
  }
  await page.keyboard.press('Escape')
  await expect(main.getByText('Limit the logins')).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/activity.png` })
  }
})
