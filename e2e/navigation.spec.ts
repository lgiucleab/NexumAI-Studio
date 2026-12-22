/** Go to definition, references and symbols in the file editor, with the real parsers. */
import { expect, test, type Page } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

const HASH = `/** Hashes a password. */
export function hash(text: string) {
  return text
}
`

/** Opens login.ts, beside these other project files. */
async function openLogin(page: Page, files: Record<string, string>) {
  await page.goto('/e2e/index.html')
  await page.evaluate((f) => Object.assign(window.__files, f), files)
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.files)
  await page.getByRole('button', { name: 'src', exact: true }).click()
  await page.getByText('login.ts').click()
  await expect(page.locator('.monaco-editor .view-lines').first()).toContainText('login')
}

/** Puts the cursor on line 5's `hash(pw)`. */
async function onHash(page: Page) {
  await page.locator('.view-line').filter({ hasText: 'return hash' }).getByText('hash').click()
}

test('F12 follows the import to its file; Back returns', async ({ page }) => {
  await openLogin(page, {
    'src/hash.ts': HASH,
    'worker/hash.ts': 'export function hash() {}\n'
  })
  await onHash(page)
  await page.keyboard.press('F12')
  // The first parse loads the WebAssembly parser, slowly when nothing is cached yet.
  await expect(page.getByRole('tab', { name: 'hash.ts' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('tab', { name: 'hash.ts' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.view-lines').first()).toContainText('Hashes a password')
  // The cursor is on the definition: typing lands there.
  await page.keyboard.type('X')
  await expect(page.locator('.view-lines').first()).toContainText('function Xhash')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.getByRole('tab', { name: 'login.ts' })).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByRole('tab', { name: 'hash.ts' })).toHaveAttribute('aria-selected', 'true')
})

test('several matches are listed; references leave out comments', async ({ page }) => {
  await openLogin(page, {
    'lib/one.ts': 'export function hash() {}\n',
    'lib/two.ts': '// hash is only named here\nexport const hash = 1\n'
  })
  await onHash(page)
  await page.keyboard.press('F12')
  const list = page.locator('.reference-zone-widget')
  await expect(list).toContainText('one.ts')
  await expect(list).toContainText('two.ts')
  await page.keyboard.press('Escape')
  await onHash(page)
  await page.keyboard.press('Shift+F12')
  // login.ts twice, one.ts and two.ts once each: not the comment.
  await expect(list).toContainText('References (4)')
})

test('Go to Symbol lists what the file declares', async ({ page }) => {
  await openLogin(page, {})
  await onHash(page)
  await page.keyboard.press('Control+Shift+O')
  await expect(page.locator('.quick-input-list')).toContainText('login')
})

test('definitions follow scope in every kind of file', async ({ page }) => {
  await page.goto('/e2e/index.html')
  const got = await page.evaluate(async () => {
    const path = '/src/lib/editor/navigation/resolve.ts'
    const { definitions } = (await import(/* @vite-ignore */ path)) as {
      definitions: (q: object, p: object) => Promise<{ path: string; line: number }[]>
    }
    const files: Record<string, string> = {
      'app/models/user.py': 'class User:\n    pass\n',
      'app/views/user.py': 'class User:\n    pass\n',
      'net/mod.rs': 'pub struct Client;\n',
      'pkg/store.go': 'package pkg\n\nfunc Open() {}\n'
    }
    const project = {
      search: async (word: string) => Object.keys(files).filter((f) => files[f]!.includes(word)),
      read: async (f: string) => files[f] ?? null,
      files: async () => Object.keys(files)
    }
    const ask = async (path: string, text: string, word: string, line: number) =>
      (await definitions({ path, text, word, line, column: 1 }, project)).map(
        (p) => `${p.path}:${p.line}`
      )
    return {
      scope: await ask(
        'a.ts',
        'const x = 1\nfunction f() {\n  const x = 2\n  return x\n}\nfunction g() { const x = 3 }\n',
        'x',
        4
      ),
      file: await ask('a.ts', 'const x = 1\nfunction f() { const x = 2 }\nx\n', 'x', 3),
      python: await ask('app/main.py', 'from app.models.user import User\nUser()\n', 'User', 2),
      rust: await ask('main.rs', 'use crate::net::Client;\nfn main() { Client; }\n', 'Client', 2),
      go: await ask('main.go', 'package main\n\nfunc main() { pkg.Open() }\n', 'Open', 3)
    }
  })
  expect(got).toEqual({
    scope: ['a.ts:3'],
    file: ['a.ts:1'],
    python: ['app/models/user.py:1'],
    rust: ['net/mod.rs:1'],
    go: ['pkg/store.go:3']
  })
})
