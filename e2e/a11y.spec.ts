// Accessibility: axe's WCAG A and AA rules on the six main screens, and F6 through the real window.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'
import { openSettings } from './fixtures/settings'

test.use({ viewport: { width: 1280, height: 800 } })

/** Opens an item of the rail. */
const rail = (item: string) => (page: Page) => page.locator(`[data-rail-item="${item}"]`).click()

/** Opens the chat that has messages. */
const chat = (page: Page) => page.locator('[data-chat-row]', { hasText: session.title }).click()

/** Each screen, how to get to it from the start, and what shows that it is there. */
const SCREENS: Record<string, [(page: Page) => Promise<unknown>, string]> = {
  chat: [chat, '[data-key]'],
  'new chat': [(page) => page.keyboard.press('ControlOrMeta+n'), 'main h1, main h2'],
  changes: [
    async (page) => {
      await chat(page)
      await openTool(page, en.changes.changes)
    },
    '[data-panel-content] textarea'
  ],
  activity: [rail('activity'), 'main [data-row]'],
  tasks: [rail('tasks'), '[data-rail-item="tasks"][aria-current]'],
  settings: [(page) => openSettings(page, 'chat'), '.settings-panel']
}

/** An agent that thought, ran a command, answered in Markdown and asks for permission. */
const HISTORY = [
  { type: 'user_message', text: 'Limit the logins', attachments: [] },
  { type: 'tool_call', id: 'b', name: 'Bash', input: { command: 'bun test' } },
  { type: 'tool_result', id: 'b', output: '3 passed', is_error: false },
  {
    type: 'text_delta',
    text: '## Done\n\n- [x] `login.ts`\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst a = 1\n```'
  },
  { type: 'permission_request', id: 'p', tool: 'Bash', input: { command: 'rm -r dist' } }
]

/** Starts the app with that chat. */
async function start(page: Page) {
  await page.addInitScript((h) => {
    window.__history = h
    window.__loginChanged = true
  }, HISTORY)
  await page.goto('/e2e/index.html')
  await expect(page.locator('[data-chat-row]').first()).toBeVisible()
}

for (const [name, [open, there]] of Object.entries(SCREENS)) {
  test(`${name} has no accessibility problems`, async ({ page }) => {
    await start(page)
    await open(page)
    await expect(page.locator(there).first()).toBeVisible()
    // Colours are measured, so whatever fades in must be done (a spinner never is).
    await page.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
          .map((a) => a.finished.catch(() => {}))
      )
    )
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      // The profile button shows initials, which axe takes for a name it should say.
      .exclude('button:has(> [data-slot="avatar"])')
      .analyze()
    expect(
      violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} ${n.html}`))
    ).toEqual([])
  })
}

test('F6 goes from the sidebar to the chat, the message box and back', async ({ page }) => {
  await start(page)
  const row = page.locator('[data-chat-row]', { hasText: session.title })
  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'true')
  await row.focus()
  await page.keyboard.press('F6')
  await expect(page.getByRole('region', { name: en.chat.messages })).toBeFocused()
  await page.keyboard.press('F6')
  await expect(page.getByPlaceholder(en.chat.placeholder)).toBeFocused()
  await page.keyboard.press('Shift+F6')
  await page.keyboard.press('Shift+F6')
  await expect(row).toBeFocused()
})
