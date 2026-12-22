/** The Files tab: making, renaming, moving, trashing and searching files. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { openLogin } from './fixtures/panel'

test('files are made, renamed, moved, searched and put in the Trash', async ({ page }) => {
  await openLogin(page, { 'src/auth/limit.ts': 'const limit = 5\n', 'notes.txt': 'limit\n' })
  const tree = page.getByTestId('file-tree')
  const row = (name: string) => tree.getByRole('button', { name, exact: true })
  const field = tree.getByRole('textbox', { name: en.files.name })
  const item = (name: string) => page.getByRole('menuitem', { name })

  // A new file in a folder, from the menu; a taken name is refused and can be changed.
  await row('auth').click({ button: 'right' })
  await item(en.files.newFile).click()
  await expect(field).toBeFocused()
  await field.fill('limit.ts')
  await field.press('Enter')
  await expect(page.getByText(en.errors.file.exists)).toBeVisible()
  await field.fill('token.ts')
  await field.press('Enter')
  await expect(row('token.ts')).toBeVisible()
  await expect(page.getByRole('tab', { name: 'token.ts' })).toBeVisible()

  // Renaming takes the open tab along.
  await row('token.ts').press('F2')
  await expect(field).toHaveValue('token.ts')
  await page.keyboard.type('jwt')
  await field.press('Enter')
  await expect(row('jwt.ts')).toBeVisible()
  await expect(page.getByRole('tab', { name: 'jwt.ts' })).toBeVisible()

  // Dragged onto another folder, and back again.
  await row('jwt.ts').dragTo(row('docs'))
  await expect(row('jwt.ts')).toBeHidden()
  await expect.poll(() => page.evaluate(() => 'docs/jwt.ts' in window.__files)).toBe(true)
  await page.getByRole('button', { name: en.rewind.undo }).click()
  await expect(row('jwt.ts')).toBeVisible()

  // Only the folder's files are searched; a result opens at its line.
  await row('auth').click({ button: 'right' })
  await item(en.files.find.inFolder).click()
  await expect(page.getByText('Find in src/auth')).toBeVisible()
  const query = page.getByRole('textbox', { name: en.files.find.query })
  await expect(query).toBeFocused()
  await query.fill('limit')
  await expect(page.getByText('Matches: 1 · Files: 1')).toBeVisible()
  await page.getByRole('button', { name: 'const limit = 5' }).click()
  await expect(page.getByRole('tab', { name: 'limit.ts' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('button', { name: en.files.find.close }).click()

  // The Trash asks first, and the file's tab closes.
  await row('limit.ts').press('Delete')
  const dialog = page.getByRole('dialog', { name: 'Move “limit.ts” to the Trash?' })
  await dialog.getByRole('button', { name: en.files.trashConfirm }).click()
  await expect(row('limit.ts')).toBeHidden()
  await expect(page.getByRole('tab', { name: 'limit.ts' })).toBeHidden()
})
