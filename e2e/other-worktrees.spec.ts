/** Worktrees made by other tools: shown on request, and a chat started in one (Phase 4 §6.1.9). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const o = en.otherWorktrees

test('a hidden worktree is shown and a chat starts in it', async ({ page }) => {
  await page.addInitScript(() => {
    window.__loginChanged = true
    window.__others = [
      {
        path: '/demo/.claude/worktrees/agent-a41',
        name: 'agent-a41',
        place: '.claude/worktrees/agent-a41',
        branch: 'worktree-agent-a41',
        source: 'claude'
      },
      { path: '/hotfix', name: 'hotfix', place: '../hotfix', branch: 'hotfix', source: 'other' }
    ]
  })
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: o.hidden.replace('{{n}}', '2') }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('region', { name: 'Claude Code' })).toContainText(
    '.claude/worktrees/agent-a41'
  )
  await dialog.getByRole('button', { name: `${o.show}: hotfix` }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: o.start.replace('{{name}}', 'hotfix') }).click()
  await expect(page.getByText(o.in.replace('{{name}}', 'hotfix'), { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: en.chat.worktreeOff })).toHaveCount(0)
  await page.getByRole('button', { name: en.chat.pickAccount }).click()
  await page.getByRole('option', { name: 'Work' }).click()
  const box = page.locator('[data-composer]')
  await box.fill('Finish the hotfix')
  await box.press('Enter')
  await expect
    .poll(() => page.evaluate(() => window.__ipc.find((i) => i.cmd === 'sessions_create')?.args))
    .toMatchObject({ new: { worktreePath: '/hotfix', useWorktree: false } })
})
