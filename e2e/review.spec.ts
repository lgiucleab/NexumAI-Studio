/** Review in a real browser: comparing, unchanged lines, marks on spaces, F7 and pictures. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

/** Opens the chat, whose folder has one changed file. */
async function openChat(page: Page) {
  await page.addInitScript(() => void (window.__loginChanged = true))
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.changes)
}

/** Opens Review on the one changed file. */
async function openReview(page: Page) {
  await openChat(page)
  await page.getByRole('button', { name: en.review.open }).click()
  await expect(page.locator('diffs-container [data-line]')).toHaveCount(5)
}

test('unchanged lines open, spaces are marked, F7 finds the change', async ({ page }) => {
  await openReview(page)
  await page.getByRole('button', { name: 'Unchanged lines: 3' }).first().click()
  await page.getByRole('button', { name: 'Unchanged lines: 3' }).last().click()
  await expect(page.getByText('Signs a person in.')).toBeVisible()
  await page.getByRole('button', { name: en.review.viewOptions }).click()
  await page.getByRole('menuitemcheckbox', { name: en.review.showSpaces }).click()
  await expect(page.locator('diffs-container [data-ws="→"]')).toHaveCount(1)
  await expect(page.locator('diffs-container [data-ws="··"]').first()).toBeAttached()
  await page.keyboard.press('F7')
  await expect(page.locator('[data-change]')).toBeFocused()
})

test('a comparison shows a picture on both sides, swiped and overlaid', async ({ page }) => {
  await openReview(page)
  await page.getByRole('button', { name: /^Compare with/ }).click()
  await page.getByPlaceholder(en.review.searchRefs).fill('auth')
  await expect(page.getByText('origin/main')).toBeHidden()
  await page.getByText('Add auth API').click()
  await expect(page.getByRole('button', { name: 'Compare with: 3f9c1ab' })).toBeVisible()
  await expect(page.getByRole('button', { name: en.review.keep, exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: /logo\.svg/ }).click()
  await expect(page.getByRole('img', { name: en.review.picture.before })).toBeVisible()
  await page.getByRole('radio', { name: en.review.picture.swipe }).click()
  const edge = page.getByRole('slider')
  await edge.press('ArrowRight')
  await expect(edge).toHaveAttribute('aria-valuenow', '55')
  const box = (await edge.locator('..').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 4, box.y + 20)
  await page.mouse.up()
  await expect(edge).toHaveAttribute('aria-valuenow', '25')
  await page.getByRole('radio', { name: en.review.picture.overlay }).click()
  await page.getByRole('slider').press('ArrowRight')
  await expect(page.getByRole('slider')).toHaveAttribute('aria-valuenow', '55')
})

test('C comments on a picked line; the comment is sent after a look at the message', async ({
  page
}) => {
  await openReview(page)
  await page.locator('diffs-container [data-line="5"][data-line-type="change-addition"]').click()
  await page.keyboard.press('c')
  const box = page.getByPlaceholder(en.review.commentPlaceholder)
  await expect(box).toBeFocused()
  await box.fill('Salt it first')
  await box.press('Enter')
  await expect(page.getByText('Your comment · line 5')).toBeVisible()
  await expect(page.getByText('Comments: 1')).toBeVisible()
  await page.getByRole('button', { name: en.review.sendToAgent }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('textbox')).toHaveValue(/src\/login\.ts:5[\s\S]*Salt it first/)
  await dialog.getByRole('button', { name: en.send.send, exact: true }).click()
  await expect(page.getByText(en.review.sentMark, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: en.review.resolve }).click()
  await expect(page.getByText('Salt it first')).toHaveCount(0)
})

test('the Git graph opens from Changes, shows a commit and goes to its branch', async ({
  page
}) => {
  await openChat(page)
  await page.getByRole('button', { name: en.scm.place.title }).click()
  await page.getByRole('button', { name: en.graph.title }).click()
  await page.getByRole('button', { name: /Limit login attempts/ }).click()
  await expect(page.getByText('src/auth/limit.ts')).toBeVisible()
  await page.getByRole('button', { name: /Limit login attempts/ }).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: en.graph.revert })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Check out nexum/login-fix' }).click()
  await expect(page.getByText('Now on nexum/login-fix')).toBeVisible()
})

test('a line an agent wrote has a bar that says who, until it is turned off', async ({ page }) => {
  await openReview(page)
  const marked = page.locator('diffs-container [data-agent-line]')
  await expect(marked).toHaveCount(1)
  await expect(marked).toHaveText('5')
  await expect(marked).toHaveAttribute('title', /^Claude.* · Fix the login bug · .*2:02/)
  await page.getByRole('button', { name: en.review.viewOptions }).click()
  await page.getByRole('menuitemcheckbox', { name: en.review.markAgents }).click()
  await expect(marked).toHaveCount(0)
})
