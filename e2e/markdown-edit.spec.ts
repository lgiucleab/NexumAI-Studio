/** Editing Markdown in its formatted view: only what is edited changes in the file. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openLogin } from './fixtures/panel'

const GUIDE = `---
title: Guide
---

Guide
=====

*  one
*  two

> [!NOTE]
> Read this.

| Command | What |
|--|--|
| dev | Runs |

End
`

/** Opens a file from the tree. */
const open = (page: Page, name: string) =>
  page.getByTestId('file-tree').getByRole('button', { name, exact: true }).click()

test('formatted text is edited, and the rest of the file stays as it was', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openLogin(page, { 'guide.md': GUIDE, 'raw.md': 'Hi\n\n<div>x</div>\n' })
  await open(page, 'guide.md')
  const doc = page.getByRole('textbox', { name: 'guide.md' })
  const saved = () => page.evaluate(() => window.__files['guide.md'])
  const menu = page.getByRole('listbox', { name: en.rich.insert })
  await expect(doc.getByRole('heading', { name: 'Guide' })).toBeVisible()
  await expect(page.getByLabel(en.rich.front)).toHaveText(/title: Guide/)

  // Typed text, made bold from the toolbar, saves itself.
  await doc.getByText('End').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' of ')
  await page.getByRole('button', { name: en.rich.bold }).click()
  await page.keyboard.type('it')
  await expect.poll(saved).toBe(GUIDE.replace('End', 'End of **it**'))

  // "/" puts a block in.
  await page.keyboard.press('Enter')
  await page.keyboard.type('/')
  await page.keyboard.type('to-do')
  await expect(menu.getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await page.keyboard.type('Ship it')
  await expect.poll(saved).toBe(GUIDE.replace('End', 'End of **it**\n\n* [ ] Ship it'))

  // "[[" links a project file.
  await page.keyboard.press('Enter')
  await page.keyboard.type('See [[login')
  await page
    .getByRole('listbox', { name: en.rich.linkFile })
    .getByRole('option', { name: 'login.ts src/login.ts' })
    .click()
  await expect.poll(saved).toContain('[login.ts](src/login.ts)')

  // Enter in the last row of a table makes another one.
  await doc.getByText('Runs').click()
  await page.keyboard.press('Enter')
  await page.keyboard.type('new')
  await expect(doc.locator('tr')).toHaveCount(3)
  await expect.poll(saved).toContain('new')
  // What was above is still written as it was.
  expect((await saved()).startsWith(GUIDE.slice(0, GUIDE.indexOf('| Command')))).toBe(true)

  // A file the editor would damage stays in Source, and says why.
  await open(page, 'raw.md')
  await expect(page.getByText(en.rich.refused.html.replace('{{line}}', '3'))).toBeVisible()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('<div>')
  expect(errors).toEqual([])
})
