/** Failed checks and refused commits go to an agent, after the message was shown (Phase 4 §6.4.1–2). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

test.beforeEach(async ({ page }) => {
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
        worktreePath: '/w/login'
      }
    ]
  )
  await page.goto('/e2e/index.html?github')
  await page.getByText('Limit logins').first().click()
})

test('the red chip opens the checks, and the log goes to the chat', async ({ page }) => {
  const chip = page.getByRole('img', { name: 'Failed checks: 1' })
  await expect(chip).toBeVisible({ timeout: 10_000 })
  await chip.click()
  const checks = page.getByRole('region', { name: en.ci.checks })
  await checks.getByRole('button', { name: /test/ }).first().click()
  await expect(checks.getByText('expected 429')).toBeVisible()
  await expect(checks.getByText('Passed: 2')).toBeVisible()
  await checks.getByRole('button', { name: en.ci.fix }).click()
  const dialog = page.getByRole('dialog', { name: en.ci.fixTitle })
  await expect(dialog.getByRole('textbox')).toHaveValue(/#42[\s\S]*<log>[\s\S]*expected 429/)
  expect(await page.evaluate(() => window.__ipc.some((i) => i.cmd === 'sessions_send'))).toBe(false)
  await dialog.getByRole('button', { name: en.send.send }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.find((i) => i.cmd === 'sessions_send')?.args))
    .toMatchObject({ id: 'sess-pr' })
})

test('merging a stack asks first and names what goes in', async ({ page }) => {
  await page.getByRole('img', { name: 'Failed checks: 1' }).click({ timeout: 10_000 })
  const stack = page.getByRole('region', { name: en.stack.title })
  await expect(stack.getByText('2 of 3 · into main')).toBeVisible()
  await stack.getByRole('button', { name: 'Merge through #42' }).click()
  const dialog = page.getByRole('dialog', { name: 'Merge through #42?' })
  await expect(dialog.getByText('#41 Auth API')).toBeVisible()
  await dialog.getByRole('button', { name: en.stack.confirm, exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.find((i) => i.cmd === 'scm_stack_merge')?.args))
    .toMatchObject({ number: 42, method: 'squash', queue: false })
})

test('a refused commit offers the same', async ({ page }) => {
  await page.getByRole('img', { name: 'Failed checks: 1' }).click({ timeout: 10_000 })
  await page
    .getByLabel(/^Message/)
    .last()
    .fill('feat: lock')
  await page.getByRole('button', { name: 'Commit', exact: true }).click()
  await expect(page.getByText(en.scm.failure.commit)).toBeVisible()
  await page.getByRole('button', { name: en.ci.fix }).last().click()
  await expect(
    page.getByRole('dialog', { name: en.ci.hookTitle }).getByRole('textbox')
  ).toHaveValue(/feat: lock[\s\S]*oxlint: 1 error/)
})

test('the pull request opens in a tab', async ({ page }) => {
  await openTool(page, en.changes.changes)
  await page.getByRole('button', { name: 'PR #42' }).click({ timeout: 10_000 })
  await expect(page.getByRole('heading', { name: 'Limit login attempts' })).toBeVisible()
  await expect(page.getByText('#42 · main ← nexum/login')).toBeVisible()
  await expect(page.getByText('src/auth/limit.ts:27')).toBeVisible()
  await page.getByRole('tab', { name: en.pr.files }).click()
  await expect(page.getByRole('button', { name: /src\/login\.ts/ }).last()).toBeVisible()
})
