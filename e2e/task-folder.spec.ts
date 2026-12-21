/** A project folder of several repositories: the draft's repositories and its request (Phase 4 §6.1.8). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const repo = (name: string, base: string | null = null) => ({
  name,
  branch: 'main',
  hasCommits: true,
  base,
  remotes: ['origin']
})

test('a new chat gets a worktree of each ticked repository', async ({ page }) => {
  await page.addInitScript(
    (repos) => {
      window.__repos = repos
    },
    [repo('api'), repo('web', 'refs/heads/develop'), repo('infra')]
  )
  await page.goto('/e2e/index.html')
  await expect(page.locator('[data-project-header]').first()).toContainText('Repos: 3')
  await page.getByRole('button', { name: en.sidebar.newSession }).click()
  await page.getByRole('button', { name: en.chat.pickAccount }).click()
  await page.getByRole('option', { name: 'Work' }).click()
  const same = page.getByRole('button', { name: en.chat.worktreeOff })
  if (await same.isVisible()) {
    await same.click()
  }
  const chips = page.getByRole('group', { name: en.taskRepos.title })
  await chips.getByRole('checkbox', { name: 'infra' }).click()
  await chips.getByRole('button', { name: 'web: from develop' }).click()
  await page.getByRole('option', { name: 'origin/new-auth' }).click()
  const box = page.locator('[data-composer]')
  await box.fill('New checkout flow')
  await box.press('Enter')
  await expect
    .poll(() =>
      page.evaluate(() => window.__ipc.find((i) => i.cmd === 'sessions_create_worktree')?.args)
    )
    .toMatchObject({
      new: {
        branch: 'nexum/new-checkout-flow',
        repos: [
          { name: 'api', base: null },
          { name: 'web', base: 'refs/remotes/origin/new-auth' }
        ]
      }
    })
})
