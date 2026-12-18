/**
 * Drag and drop (spec step 2.7) in a real browser: projects reorder in the sidebar with the mouse
 * and the keyboard, and the right panel's tabs reorder.
 */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { project, session } from './fixtures/data'

/** Boots with two more projects in the sidebar. */
async function boot(page: Page) {
  await page.addInitScript(() => {
    window.__moreProjects = ['api-server', 'docs-site']
  })
  await page.goto('/e2e/index.html')
  await expect(page.getByText('docs-site')).toBeVisible()
}

/**
 * Waits for the screen-reader message. dnd-kit measures the list a frame after Space and moves
 * the target a frame after an arrow, so a key sent in the same frame (only a script can) is lost.
 */
const announced = (page: Page, text: string) =>
  expect(page.getByText(text, { exact: true })).toBeAttached()

/**
 * Space on the focused item, then one timer tick: dnd-kit's KeyboardSensor starts listening for
 * the arrow keys in a setTimeout after the lift, so an arrow sent before it is dropped.
 */
async function lift(page: Page) {
  await page.keyboard.press('Space')
  await page.evaluate(() => new Promise((done) => setTimeout(done)))
}

/** The project headers' names, top to bottom. */
const projectOrder = (page: Page) =>
  page
    .locator('[data-project-header]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-project-header')))

/** The ids the app last saved with projects_reorder. */
const savedOrder = (page: Page) =>
  page.evaluate(
    () =>
      (window.__ipc.findLast((c) => c.cmd === 'projects_reorder')?.args as { ids?: string[] })?.ids
  )

test('a project dragged with the mouse moves above another and the order is saved', async ({
  page
}) => {
  await boot(page)
  const from = page.getByRole('button', { name: 'docs-site' })
  const to = page.getByRole('button', { name: project.name, exact: true })
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + 20, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + 20, a.y + a.height / 2 - 10, { steps: 4 })
  await page.mouse.move(b.x + 20, b.y + 4, { steps: 10 })
  await page.mouse.up()
  await expect.poll(() => projectOrder(page)).toEqual(['docs-site', project.name, 'api-server'])
  expect(await savedOrder(page)).toEqual(['proj-3', project.id, 'proj-2'])
})

test('a short click on a project header still folds it', async ({ page }) => {
  await boot(page)
  const header = page.getByRole('button', { name: project.name, exact: true })
  await header.click()
  await expect(header).toHaveAttribute('aria-expanded', 'false')
  expect(await savedOrder(page)).toBeUndefined()
})

test('a project moves with the keyboard: Space lifts, arrows move, Space drops', async ({
  page
}) => {
  await boot(page)
  await page.getByRole('button', { name: 'api-server' }).focus()
  await lift(page)
  await announced(page, 'api-server is at position 2 of 3.')
  await page.keyboard.press('ArrowDown')
  await announced(page, 'api-server is at position 3 of 3.')
  await page.keyboard.press('Space')
  await expect.poll(() => projectOrder(page)).toEqual([project.name, 'docs-site', 'api-server'])
  // Escape puts a lifted project back.
  await page.getByRole('button', { name: 'docs-site' }).focus()
  await lift(page)
  await announced(page, 'docs-site is at position 2 of 3.')
  await page.keyboard.press('ArrowUp')
  await announced(page, 'docs-site is at position 1 of 3.')
  await page.keyboard.press('Escape')
  await announced(page, 'Cancelled. docs-site went back to its place.')
  await expect.poll(() => projectOrder(page)).toEqual([project.name, 'docs-site', 'api-server'])
})

test('a panel tab moves with the keyboard and the order stays', async ({ page }) => {
  // A wide panel: in a narrow one an arrow first scrolls the strip to the next tab (dnd-kit).
  await page.addInitScript(() => localStorage.setItem('nexum.rightPanelWidth', '600'))
  await boot(page)
  await page.getByText(session.title).first().click()
  const tabs = page.getByRole('tablist', { name: en.changes.tabs })
  for (const item of [en.changes.files, en.changes.tasks]) {
    await page.getByRole('button', { name: en.changes.newTab }).click()
    await page.getByRole('menuitem', { name: item }).click()
  }
  const names = () => tabs.getByRole('tab').allInnerTexts()
  await expect.poll(names).toEqual([en.changes.changes, en.changes.files, en.changes.tasks])
  await tabs.getByRole('tab', { name: en.changes.tasks }).focus()
  await lift(page)
  await announced(page, `${en.changes.tasks} is at position 3 of 3.`)
  await page.keyboard.press('ArrowLeft')
  await announced(page, `${en.changes.tasks} is at position 2 of 3.`)
  await page.keyboard.press('ArrowLeft')
  await announced(page, `${en.changes.tasks} is at position 1 of 3.`)
  await page.keyboard.press('Space')
  await expect.poll(names).toEqual([en.changes.tasks, en.changes.changes, en.changes.files])
})

test('a panel tab dragged with the mouse lands where the bar showed', async ({ page }) => {
  // A wide panel, so both tabs are in view for the pointer.
  await page.addInitScript(() => localStorage.setItem('nexum.rightPanelWidth', '600'))
  await boot(page)
  await page.getByText(session.title).first().click()
  const tabs = page.getByRole('tablist', { name: en.changes.tabs })
  await page.getByRole('button', { name: en.changes.newTab }).click()
  await page.getByRole('menuitem', { name: en.changes.files }).click()
  const a = (await tabs.getByRole('tab', { name: en.changes.files }).boundingBox())!
  const b = (await tabs.getByRole('tab', { name: en.changes.changes }).boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 - 10, a.y + a.height / 2, { steps: 4 })
  await page.mouse.move(b.x + 8, b.y + b.height / 2, { steps: 10 })
  await expect(tabs.locator('span.bg-foreground')).toHaveCount(1)
  await page.mouse.up()
  await expect
    .poll(() => tabs.getByRole('tab').allInnerTexts())
    .toEqual([en.changes.files, en.changes.changes])
})
