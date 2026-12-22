// A worktree chat created in the background (spec 6.1.3) in the real page: its progress, moving
// away and back, queued messages, a failure retried, and a cancel that gives the message back.
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { account, session } from './fixtures/data'

const c = en.creating
const made = {
  ...session,
  id: 'sess-new',
  title: 'Add rate limiting',
  worktreePath: '/worktrees/add-rate-limiting',
  branch: 'nexum/add-rate-limiting'
}

test.use({ viewport: { width: 1280, height: 760 } })

/** Opens a new chat with a worktree and sends its first message. */
async function start(page: Page) {
  // A repository with a commit: worktrees need one.
  await page.addInitScript(() => void (window.__loginChanged = true))
  await page.goto('/e2e/index.html')
  await expect(page.getByText(session.title).first()).toBeVisible()
  await page.getByRole('button', { name: en.sidebar.newSession, exact: true }).click()
  const box = page.getByRole('textbox', { name: en.chat.placeholder })
  await box.fill('Add rate limiting')
  await page.getByRole('button', { name: en.chat.pickAccount }).click()
  await page.getByRole('option', { name: account.name }).click()
  await expect(page.getByRole('button', { name: en.chat.worktreeOn })).toBeVisible()
  await box.press('Enter')
  await expect(page.getByText(c.steps.worktree)).toBeVisible()
}

/** The messages the CLI was sent, in order. */
const sent = (page: Page) =>
  page.evaluate(() =>
    window.__ipc
      .filter((i) => i.cmd === 'sessions_send')
      .map((i) => (i.args as { text: string }).text)
  )

test('progress shows in the chat and the sidebar, and finishing moves nothing', async ({
  page
}) => {
  await start(page)
  await page.evaluate(() => window.__creation?.report({ step: 'worktree', percent: 62 }))
  await expect(page.getByRole('progressbar', { name: c.steps.worktree })).toHaveAttribute(
    'aria-valuenow',
    '62'
  )
  await expect(page.getByText(`${c.working} · 62%`)).toBeVisible()
  const box = page.getByRole('textbox', { name: c.placeholder })
  await box.fill('And add tests')
  await box.press('Enter')
  await expect(page.getByText(c.queued)).toBeVisible()
  await page.evaluate(() => window.__creation?.report({ step: 'files', percent: null }))
  await expect(page.getByText(c.steps.files)).toBeVisible()

  // Off to another chat; the new one arrives behind it.
  await page.getByText(session.title).first().click()
  const other = page.getByRole('textbox', { name: en.chat.placeholder })
  await other.fill('typing here')
  await page.evaluate((s) => window.__creation?.done(s), made)
  await expect(page.getByText(c.copying).first()).toBeHidden()
  await expect(other).toHaveValue('typing here')
  await expect(other).toBeFocused()
  await expect.poll(() => sent(page)).toEqual(['Add rate limiting', 'And add tests'])
})

test('what is being typed survives the chat taking over', async ({ page }) => {
  await start(page)
  await page.getByRole('textbox', { name: c.placeholder }).fill('half a thou')
  await page.evaluate((s) => window.__creation?.done(s), made)
  const box = page.getByRole('textbox', { name: en.chat.placeholder })
  await expect(box).toHaveValue('half a thou')
  await expect(box).toBeFocused()
})

test('a failure can be retried, and a cancel gives the message back', async ({ page }) => {
  await start(page)
  await page.evaluate(() =>
    window.__creation?.fail({ code: 'git.failed', message: 'fatal: No space left on device' })
  )
  await expect(page.getByRole('alert')).toHaveText('fatal: No space left on device')
  await expect(page.getByRole('textbox', { name: c.retryToSend })).toBeVisible()
  await page.getByRole('button', { name: c.retry }).click()
  await expect(page.getByRole('alert')).toBeHidden()
  await page.getByRole('button', { name: en.common.cancel, exact: true }).click()
  await expect(page.getByRole('textbox', { name: en.chat.placeholder })).toHaveValue(
    'Add rate limiting'
  )
  await expect(page.getByText(c.working)).toHaveCount(0)
})

test('a picked start and a typed name reach the request', async ({ page }) => {
  await page.addInitScript(() => void (window.__loginChanged = true))
  await page.goto('/e2e/index.html')
  await expect(page.getByText(session.title).first()).toBeVisible()
  await page.getByRole('button', { name: en.sidebar.newSession, exact: true }).click()
  const box = page.getByRole('textbox', { name: en.chat.placeholder })
  await box.fill('Add rate limiting')
  await page.getByRole('button', { name: en.chat.pickAccount }).click()
  await page.getByRole('option', { name: account.name }).click()
  await page.getByRole('button', { name: 'from main' }).click()
  const name = page.getByRole('textbox', { name: en.branchFrom.name, exact: true })
  await name.pressSequentially(':rocke')
  await expect(page.getByRole('option', { name: ':rocket:' })).toBeVisible()
  await name.press('Enter')
  await name.pressSequentially(' limits')
  await expect(name).toHaveValue('🚀 limits')
  await page.getByRole('option', { name: 'origin/new-auth' }).click()
  // The closing popover gives the focus back to its button; a key sent before that would land there.
  await expect(name).toBeHidden()
  await expect(page.getByRole('button', { name: 'from origin/new-auth' })).toBeFocused()
  await box.press('Enter')
  await expect(page.getByText(c.steps.worktree)).toBeVisible()
  const asked = await page.evaluate(
    () => window.__ipc.find((i) => i.cmd === 'sessions_create_worktree')?.args
  )
  expect(asked).toMatchObject({
    new: {
      title: '🚀 limits',
      branch: 'nexum/rocket-limits',
      base: 'refs/remotes/origin/new-auth'
    }
  })
})

test('a pasted issue address becomes a chip and goes with the message', async ({ page }) => {
  await page.addInitScript(() => void (window.__loginChanged = true))
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.sidebar.newSession, exact: true }).click()
  const box = page.getByRole('textbox', { name: en.chat.placeholder })
  await box.fill('Fix this one please')
  await page.getByRole('button', { name: en.chat.pickAccount }).click()
  await page.getByRole('option', { name: account.name }).click()
  await box.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', 'https://github.com/o/r/issues/482')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true }))
  })
  await expect(page.getByText('Login fails after token refresh')).toBeVisible()
  await box.press('Enter')
  await expect(page.getByText(c.steps.worktree)).toBeVisible()
  const asked = await page.evaluate(
    () => window.__ipc.find((i) => i.cmd === 'sessions_create_worktree')?.args
  )
  expect(asked).toMatchObject({
    new: {
      title: 'Login fails after token refresh',
      branch: 'nexum/482-login-fails-after-token-refresh',
      link: 'https://github.com/o/r/issues/482'
    }
  })
})
