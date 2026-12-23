/**
 * First end-to-end suite (spec step 2.0): the real frontend against the mocked
 * backend in e2e/fixtures. Text comes from the English catalog, so copy edits
 * don't break it.
 */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import fr from '../src/i18n/fr.json' with { type: 'json' }
import { project, reply, session } from './fixtures/data'

/** The streamed reply's text, as the transcript shows it. */
const replyText = reply.flatMap((e) => (e.type === 'text_delta' ? [e.text] : [])).join('')

/** Opens the app and waits for the sidebar. */
async function boot(page: Page) {
  await page.goto('/e2e/index.html')
  await expect(page.getByText(project.name)).toBeVisible()
}

/** Clicks a section in the open Settings dialog (the empty tab group also offers a Browser). */
async function settingsSection(page: Page, name: string) {
  await page
    .getByRole('dialog', { name: en.settings.title })
    .getByRole('button', { name, exact: true })
    .click()
}

/** Opens the fixture chat and types `text` into its composer. */
async function typeInChat(page: Page, text: string) {
  await page.getByText(session.title).first().click()
  const box = page.getByPlaceholder(en.chat.placeholder)
  await box.fill(text)
  await box.press('Enter')
}

test('the app boots and the sidebar lists the project and its chat', async ({ page }) => {
  await boot(page)
  await expect(page.getByText(en.sidebar.projects, { exact: true })).toBeVisible()
  // The empty tab group lists the chat too; this checks the sidebar's row.
  await expect(page.getByRole('complementary').getByText(session.title)).toBeVisible()
})

test('Settings opens from the profile menu and switches the theme', async ({ page }) => {
  await boot(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.appearance, { exact: true }).click()
  await page
    .getByRole('radiogroup', { name: en.settings.theme })
    .getByRole('radio', { name: en.settings.light })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page
    .getByRole('radiogroup', { name: en.settings.theme })
    .getByRole('radio', { name: en.settings.dark })
    .click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('Settings → Privacy: usage data is off until turned on, and the id can be reset', async ({
  page
}) => {
  await boot(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.privacy, { exact: true }).click()
  const share = page.getByRole('switch', { name: en.settings.privacy.share })
  await expect(share).not.toBeChecked()
  await expect(page.getByText(en.settings.privacy.sent.title)).toBeVisible()
  await share.click()
  await expect(share).toBeChecked()
  await page.getByRole('button', { name: en.settings.privacy.reset }).click()
  await expect(page.getByText('00000000-0000-4000-8000-000000000002')).toBeVisible()
})

test('Settings → SSH: Use system SSH stays on after a reload', async ({ page }) => {
  await boot(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.ssh, { exact: true }).click()
  const system = page.getByRole('switch', { name: en.settings.ssh.system })
  await expect(system).not.toBeChecked()
  await system.click()
  await expect(system).toBeChecked()
  await page.reload()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.ssh, { exact: true }).click()
  await expect(page.getByRole('switch', { name: en.settings.ssh.system })).toBeChecked()
})

test('Settings → Browser: with Chromium in the build, the engine switch keeps its choice', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__engines = ['system', 'chromium']
  })
  await boot(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await settingsSection(page, en.settings.sections.browser)
  await expect(page.getByRole('radio', { name: en.settings.browser.system })).toBeChecked()
  await page.getByRole('radio', { name: en.settings.browser.chromium }).click()
  await expect(page.getByText(en.settings.browser.beta)).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await settingsSection(page, en.settings.sections.browser)
  await expect(page.getByRole('radio', { name: en.settings.browser.chromium })).toBeChecked()
})

test('choosing French in Settings loads it, says it is machine-translated, and survives a reload', async ({
  page
}) => {
  await boot(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  await page.getByText(en.settings.sections.appearance, { exact: true }).click()
  await page.getByRole('combobox', { name: en.settings.language }).click()
  await page.getByRole('option', { name: 'Français' }).click()
  await expect(page.getByText(fr.settings.machineTranslated)).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: fr.profileMenu.open })).toBeVisible()
})

test('a chat message goes to the adapter and its reply streams in', async ({ page }) => {
  await boot(page)
  await typeInChat(page, 'Why does login fail?')
  await expect(page.getByTestId('pane').getByText(replyText)).toBeVisible()
  const sent = await page.evaluate(() => window.__ipc.find((c) => c.cmd === 'sessions_send')?.args)
  expect(sent).toMatchObject({ id: session.id, text: 'Why does login fail?' })
})

test('a failed send tells the user why', async ({ page }) => {
  await boot(page)
  await page.evaluate(() => {
    window.__fail.sessions_send = { code: 'cli.failed', message: 'exit status 1' }
  })
  await typeInChat(page, 'Why does login fail?')
  const toast = page.locator('[data-sonner-toast]', { hasText: en.errors.cli.failed })
  await expect(toast).toBeVisible()
  // Errors stay until the user closes them.
  await page.waitForTimeout(4500)
  await expect(toast).toBeVisible()
  await toast.getByRole('button', { name: en.ui.toast.close }).click()
  await expect(toast).toBeHidden()
})

test('Settings search: type, pick a result, land on the tinted row (spec 3.13)', async ({
  page
}) => {
  await boot(page)
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  const box = page.getByRole('combobox', { name: en.settings.search })
  await expect(box).toBeFocused()
  await page.keyboard.type('font')
  const first = page.getByRole('option').first()
  await expect(first).toContainText(en.settings.chat.fontFamily)
  await page.keyboard.press('Enter')
  await expect(
    page
      .getByRole('dialog', { name: en.settings.title })
      .getByRole('heading', { name: en.settings.sections.chat, exact: true })
  ).toBeVisible()
  await expect(page.locator('[data-setting="fontFamily"]')).toHaveClass(/settings-target-highlight/)
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('')
  await expect(page.getByRole('dialog', { name: en.settings.title })).toBeVisible()
})

test('the nexum command is put in the terminal and taken away', async ({ page }) => {
  const T = en.settings.terminal
  await page.goto('/e2e/index.html')
  await page.getByRole('button', { name: en.profileMenu.open }).click()
  await page.getByRole('menuitem', { name: en.settings.title }).click()
  const settings = page.getByRole('dialog', { name: en.settings.title })
  await settings.getByRole('button', { name: en.settings.sections.terminal, exact: true }).click()
  await settings.getByRole('button', { name: T.commandInstall }).click()
  await expect(settings.getByRole('status')).toContainText('/home/me/.local/bin')
  await page.screenshot({ path: 'test-results/nexum-command.png' })
  await settings.getByRole('button', { name: T.commandRemove }).click()
  await expect(settings.getByRole('button', { name: T.commandInstall })).toBeVisible()
})
