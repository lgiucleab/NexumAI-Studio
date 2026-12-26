// Shared paths (spec 6.1.2) in the real page: a project's Settings page adds and removes paths,
// and a worktree that did not get everything says so.
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { project, session } from './fixtures/data'
import { unfold } from './fixtures/settings'

const s = en.hooks.settings.shared

test.use({ viewport: { width: 1280, height: 760 } })

test('a shared path is picked, typed and removed', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await expect(page.getByText(session.title).first()).toBeVisible()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page
    .getByRole('navigation', { name: en.settings.title })
    .getByRole('button', { name: project.name })
    .click()
  await unfold(page, en.settings.project.advanced)
  const shared = page.getByRole('group', { name: s.title })
  await shared.getByRole('button', { name: s.add }).click()
  await expect(page.getByRole('option', { name: 'node_modules' })).toBeDisabled()
  await page.getByRole('option', { name: '.env' }).click()
  await expect(shared.getByRole('listitem')).toHaveText(['node_modules', '.env'])
  await shared.getByRole('button', { name: s.add }).click()
  await page.getByRole('combobox', { name: s.placeholder }).fill('packages/ui/dist')
  await page.keyboard.press('Enter')
  await expect(shared.getByRole('listitem')).toHaveText([
    'node_modules',
    '.env',
    'packages/ui/dist'
  ])
  await shared
    .getByRole('button', { name: s.remove.replace('{{path}}', 'node_modules'), exact: true })
    .click()
  await expect(shared.getByRole('listitem')).toHaveText(['.env', 'packages/ui/dist'])
})

test('what a new worktree did not get is named in a message', async ({ page }) => {
  await page.goto('/e2e/index.html')
  await expect(page.getByText(session.title).first()).toBeVisible()
  await page.evaluate(() =>
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<unknown> }
      }
    ).__TAURI_INTERNALS__.invoke('plugin:event|emit', {
      event: 'worktree://left-out',
      payload: ['datasets']
    })
  )
  await expect(page.getByText(en.hooks.leftOut.title)).toBeVisible()
  await expect(page.getByText(en.hooks.leftOut.body.replace('{{paths}}', 'datasets'))).toBeVisible()
})
