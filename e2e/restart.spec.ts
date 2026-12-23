/** Chats whose agent stopped mid-turn (Phase 4 §6.2.11): Restart, and going on by themselves. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { RESTART_PROMPT } from '../src/features/chat/restartPrompt'
import { session } from './fixtures/data'

const stopped = {
  ...session,
  id: 'sess-9',
  title: 'Limit the logins',
  status: 'error',
  lastActivityAt: Date.now()
}

test('Restart asks the agent to carry on, and the chat says so', async ({ page }) => {
  await page.addInitScript(
    ([s, text]) => {
      window.__sessions = [s] as never
      window.__reply = [{ type: 'user_message', text: text as string, attachments: [] }]
    },
    [stopped, RESTART_PROMPT] as const
  )
  await page.goto('/e2e/index.html')
  await page
    .locator('aside')
    .getByRole('button', { name: /^Limit the logins/ })
    .click()
  const bar = page.getByRole('status').filter({ hasText: 'stopped while this response' })
  await expect(bar).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/restart.png` })
  }
  await bar.getByRole('button', { name: en.restart.button }).click()
  await expect(page.locator('main').getByText(en.restart.asked)).toBeVisible()
  expect(
    await page.evaluate(() => window.__ipc.findLast((i) => i.cmd === 'sessions_send')?.args)
  ).toMatchObject({ id: 'sess-9' })
})

test('a chat the last run cut off goes on when the app opens', async ({ page }) => {
  await page.addInitScript((s) => {
    window.__sessions = [s] as never
    window.__cutOff = ['sess-9']
  }, stopped)
  await page.goto('/e2e/index.html')
  await expect
    .poll(() => page.evaluate(() => window.__ipc.filter((i) => i.cmd === 'sessions_send').length))
    .toBe(1)
})

test('a chat that went on while the app was closed says so until it is opened', async ({
  page
}) => {
  await page.addInitScript((s) => {
    window.__sessions = [{ ...s, status: 'idle', lastActivityAt: Date.now() }] as never
    window.__back = [{ id: 'sess-9', state: 'done' }]
  }, stopped)
  await page.goto('/e2e/index.html')
  const says = page.getByText(en.sidebar.back.done)
  await expect(says).toBeVisible()
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/back.png`, animations: 'disabled' })
  }
  await says.click()
  await expect(says).toBeHidden()
})

test('the first quit says that agents go on; Quit Completely asks before it ends them', async ({
  page
}) => {
  await page.addInitScript(() => localStorage.setItem('nexum.keepRunning', 'on'))
  await page.goto('/e2e/index.html')
  const shot = async (name: string) => {
    if (process.env.SHOT) {
      await page.screenshot({ path: `${process.env.SHOT}/${name}.png`, animations: 'disabled' })
    }
  }
  await page.getByRole('button', { name: en.appMenu.open }).click()
  await page.getByRole('menuitem', { name: en.appMenu.file }).click()
  await page.getByRole('menuitem', { name: en.appMenu.exit }).click()
  await expect(page.getByText('2 agents keep working')).toBeVisible()
  await shot('quit-first')
  await page.getByRole('button', { name: en.quit.completely }).click()
  await expect(page.getByText('2 agents · 3 terminals')).toBeVisible()
  await shot('quit-all')
  await page.getByRole('button', { name: en.quit.cancel }).click()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByRole('button', { name: en.settings.sections.terminal, exact: true }).click()
  await expect(page.getByText('2 agents · 3 terminals')).toBeVisible()
  await shot('quit-settings')
  await page.getByRole('button', { name: en.settings.terminal.stopAll }).click()
  await page.getByRole('button', { name: en.quit.stop.confirm, exact: true }).click()
  const calls = await page.evaluate(() => window.__ipc.map((c) => c.cmd))
  expect(calls).toContain('background_stop')
  expect(calls).not.toContain('quit_completely')
})
