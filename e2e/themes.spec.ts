/** Adding a theme plugin in a real browser (Phase 4 §6.7.4). */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }

const T = en.settings.themes

test('a theme is added after its question, colors the page and code, and is removed', async ({
  page
}) => {
  await page.addInitScript(() => {
    window.__history = [
      { type: 'user_message', text: 'Show me', attachments: [] },
      { type: 'text_delta', text: '```ts\nconst a = "b"\n```' }
    ]
  })
  await page.goto('/e2e/index.html')
  const settings = async () => {
    await page.getByRole('button', { name: en.profileMenu.open }).click()
    await page.getByRole('menuitem', { name: en.settings.title }).click()
    const name = en.settings.sections.appearance
    await page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  }
  await settings()
  const list = page.getByRole('radiogroup', { name: T.title })
  await page.getByRole('button', { name: T.add }).click()
  const dialog = page.getByRole('dialog')
  const address = dialog.getByRole('textbox', { name: T.address })
  await address.fill('https://github.com/ana/nothing')
  await dialog.getByRole('button', { name: T.look }).click()
  await expect(dialog.getByRole('alert')).toHaveText(en.errors.themes.none)
  await address.fill('https://github.com/ana/solarized')
  await dialog.getByRole('button', { name: T.look }).click()
  await expect(dialog).toContainText('A theme by @ana. It can only:')
  const background = () =>
    page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--background'))
  // Nothing changes before the answer.
  expect(await background()).toBe('#0c0b0a')
  await dialog.screenshot({ path: 'test-results/theme-add.png' })
  await dialog.getByRole('button', { name: T.confirm }).click()
  await expect(list.getByRole('radio', { name: /Solarized Dark/ })).toBeChecked()
  expect(await background()).toBe('#002b36')
  const accent = await page.evaluate(() =>
    getComputedStyle(document.body).getPropertyValue('--accent')
  )
  expect(accent).toMatch(/^#[0-9a-f]{6}$/)
  // The open window follows too, not only what is behind it.
  await expect(page.getByRole('dialog', { name: en.settings.title })).toHaveCSS(
    'background-color',
    'rgb(7, 54, 66)'
  )
  await page.screenshot({ path: 'test-results/theme-settings.png' })

  // It is kept, and code in a chat takes its colors.
  await page.reload()
  await expect.poll(background).toBe('#002b36')
  await page.getByText('Fix the login bug').first().click()
  const word = page.locator('.code-hl', { hasText: 'const' }).first()
  await expect(word).toHaveCSS('color', 'rgb(133, 153, 0)')
  await page.screenshot({ path: 'test-results/theme-chat.png' })
  await settings()
  await list.getByRole('button', { name: en.settings.terminal.remove }).click()
  expect(await background()).toBe('#0c0b0a')
})
