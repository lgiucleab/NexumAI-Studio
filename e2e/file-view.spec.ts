/** The read-only code editor in a real browser (spec step 2.9): Monaco and tree-sitter, bundled. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'

test('a project file opens in Monaco, coloured, on the panel background, offline', async ({
  page
}) => {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (!['localhost', '127.0.0.1'].includes(url.hostname) && url.protocol.startsWith('http')) {
      external.push(r.url())
    }
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.changes.newTab }).click()
  await page.getByRole('menuitem', { name: en.changes.files }).click()
  await page.getByRole('button', { name: 'src' }).click()
  await page.getByText('login.ts').click()
  const editor = page.locator('.monaco-editor').first()
  await expect(editor).toBeVisible()
  await expect(editor.locator('.view-lines')).toContainText('export async function login')
  // Read-only: typing changes nothing.
  await editor.locator('.view-lines').click()
  await page.keyboard.type('zzz')
  await expect(editor.locator('.view-lines')).not.toContainText('zzz')
  // TypeScript colouring came from the bundled language (keywords get their own class).
  expect(await editor.locator('.view-lines span[class*="mtk"]').count()).toBeGreaterThan(3)
  // The editor's background is the app's own.
  const [bg, token] = await page.evaluate(() => [
    getComputedStyle(document.querySelector('.monaco-editor-background')!).backgroundColor,
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
  ])
  expect(bg).toBe('rgb(25, 25, 25)')
  expect(token).toBe('#191919')
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('in the light theme the editor takes the light background', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nexum.theme', 'light'))
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await page.getByRole('button', { name: en.changes.newTab }).click()
  await page.getByRole('menuitem', { name: en.changes.files }).click()
  await page.getByRole('button', { name: 'src' }).click()
  await page.getByText('login.ts').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('login')
  const bg = await page.evaluate(
    () => getComputedStyle(document.querySelector('.monaco-editor-background')!).backgroundColor
  )
  expect(bg).toBe('rgb(250, 249, 245)')
})

test('tree-sitter loads from the bundle and finds a definition', async ({ page }) => {
  await page.goto('/e2e/index.html')
  const sites = await page.evaluate(async () => {
    const path = '/src/lib/editor/tree-sitter/runtime.ts'
    const { findDefinitionsInText } = await import(/* @vite-ignore */ path)
    return findDefinitionsInText(
      'typescript',
      'const a = 1\nexport function login(name: string) {\n  return name\n}\n',
      'login'
    )
  })
  expect(sites).toEqual([{ line: 2, column: 17, endLine: 2, endColumn: 22 }])
})
