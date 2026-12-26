/** CSV tables, pictures, and sound and video in the file tab. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openLogin } from './fixtures/panel'

const USERS = 'name,plan,logins\r\n"Chen",pro,19\r\nAna,"pro",42\r\nBen,fre,7\r\n'

test('a CSV file is edited as a table, and only the edited cell changes', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await openLogin(page, { 'users.csv': USERS })
  const open = (name: string) =>
    page.getByTestId('file-tree').getByRole('button', { name, exact: true }).click()
  const saved = () => page.evaluate(() => window.__files['users.csv'])
  await open('users.csv')
  const grid = page.getByRole('grid', { name: 'users.csv' })
  const names = grid.locator('[role="gridcell"][aria-colindex="2"]')
  const cell = (name: string) => grid.getByRole('gridcell', { name, exact: true })
  await expect(names).toHaveText(['Chen', 'Ana', 'Ben'])

  // Sorting and filtering change what is shown, not the file.
  await grid.getByRole('button', { name: 'Sort by name' }).click()
  await expect(names).toHaveText(['Ana', 'Ben', 'Chen'])

  // Click a cell and type; Enter keeps it and goes down.
  await cell('fre').click()
  const field = grid.getByRole('textbox')
  await expect(field).toHaveValue('fre')
  await page.keyboard.press('End')
  await page.keyboard.type('e')
  await page.keyboard.press('Enter')
  await expect.poll(saved).toBe(USERS.replace('fre', 'free'))
  // The keyboard goes on from there: up to Ben, right to the logins, typed over.
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('8,5')
  await page.keyboard.press('Tab')
  await expect.poll(saved).toBe(USERS.replace('fre,7', 'free,"8,5"'))
  await page.keyboard.press('Control+z')
  await expect.poll(saved).toBe(USERS.replace('fre', 'free'))

  // Escape leaves the cell as it was.
  await cell('Ana').click()
  await page.keyboard.type('xx')
  await page.keyboard.press('Escape')
  await expect(cell('Ana')).toBeVisible()

  // A column, from the menu.
  await cell('Ana').click()
  await page.getByRole('button', { name: en.csv.column, exact: true }).click()
  await page.getByRole('menuitem', { name: en.csv.deleteColumn }).click()
  await expect.poll(saved).toBe('plan,logins\r\npro,19\r\n"pro",42\r\nfree,7\r\n')

  await page.getByRole('searchbox', { name: en.csv.filter }).fill('free')
  await expect(grid.getByRole('gridcell')).toHaveText(['free', '7'])
  await page.getByRole('radio', { name: en.csv.text }).click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('plan,logins')
  expect(errors).toEqual([])
})

test('sound and pictures show, and a sound opens in its app', async ({ page }) => {
  await openLogin(page, { 'beep.wav': '', 'logo.png': '' })
  const open = (name: string) =>
    page.getByTestId('file-tree').getByRole('button', { name, exact: true }).click()
  await open('beep.wav')
  const sound = page.locator('audio')
  await expect.poll(() => sound.evaluate((a: HTMLAudioElement) => a.duration)).toBeGreaterThan(0)
  await page.getByRole('button', { name: en.changes.openFile, exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.__ipc.some((c) => c.cmd === 'open_project_file')))
    .toBe(true)
  await open('logo.png')
  await expect(page.getByRole('img', { name: 'logo.png' })).toHaveAttribute('src', /^blob:/)
})
