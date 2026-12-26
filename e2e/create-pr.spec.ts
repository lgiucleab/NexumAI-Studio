/** Create PR in one click (Orca parity): a hook stops the commit, and Try again goes on to the pull request. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

test('commits, pushes and creates it, and goes on after a hook stopped it', async ({ page }) => {
  await page.addInitScript(
    (sessions) => {
      window.__sessions = sessions
    },
    [
      {
        ...session,
        id: 'sess-pr',
        title: 'Limit logins',
        branch: 'nexum/login',
        worktreePath: '/w'
      }
    ]
  )
  await page.goto('/e2e/index.html?newpr')
  await page.getByText('Limit logins').first().click()
  await openTool(page, en.changes.changes)
  await page.getByRole('button', { name: en.scm.pr.submit }).first().click()
  await expect(page.getByText(en.scm.failure.commit)).toBeVisible()
  // The written message is kept for the next try.
  await expect(page.getByRole('textbox', { name: en.scm.message })).toHaveValue(
    'feat: limit logins'
  )
  await page.getByRole('button', { name: en.scm.failure.retry }).click()
  await expect(page.getByText(en.scm.pr.step.push)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Pull request 42' })).toBeVisible()
  const made = await page.evaluate(
    () => window.__ipc.find((i) => i.cmd === 'scm_pr_create')?.args as { pr: unknown }
  )
  expect(made.pr).toEqual({
    title: 'Limit logins',
    body: 'Five tries, then a wait.',
    base: 'main',
    draft: false
  })
})
