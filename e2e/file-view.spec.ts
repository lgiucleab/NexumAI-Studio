/** The read-only code editor in a real browser (spec step 2.9): Monaco and tree-sitter, bundled. */
import { expect, test } from '@playwright/test'
import en from '../src/i18n/en.json' with { type: 'json' }
import { session } from './fixtures/data'
import { openTool } from './fixtures/panel'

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
  await openTool(page, en.changes.files)
  await page.getByRole('button', { name: 'src', exact: true }).click()
  await page.getByText('login.ts').click()
  const editor = page.locator('.monaco-editor').first()
  await expect(editor).toBeVisible()
  await expect(editor.locator('.view-lines')).toContainText('export async function login')
  // Typing is saved by itself, based on what the file held.
  await editor.locator('.view-lines').click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('// zzz ')
  await expect(editor.locator('.view-lines')).toContainText('// zzz')
  await expect(page.getByText(en.editor.saved, { exact: true })).toBeVisible()
  const saved = await page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'files_save'))
  expect(saved).toHaveLength(1)
  expect(saved[0]!.args).toMatchObject({ path: 'src/login.ts' })
  const { text, expected } = saved[0]!.args as { text: string; expected: string }
  expect(text).toBe(`// zzz ${expected}`)
  // TypeScript colouring came from the bundled language (keywords get their own class).
  expect(await editor.locator('.view-lines span[class*="mtk"]').count()).toBeGreaterThan(3)
  // The editor's background is the app's own.
  const [bg, token] = await page.evaluate(() => [
    getComputedStyle(document.querySelector('.monaco-editor-background')!).backgroundColor,
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim()
  ])
  expect(bg).toBe('rgb(12, 11, 10)')
  expect(token).toBe('#0c0b0a')
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('a file changed by an agent under unsaved text asks, and keeps the undo history', async ({
  page
}) => {
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.files)
  await page.getByRole('button', { name: 'src', exact: true }).click()
  await page.getByText('login.ts').click()
  const lines = page.locator('.monaco-editor .view-lines').first()
  await expect(lines).toContainText('login')
  await lines.click()
  await page.keyboard.press('Control+Home')
  await page.keyboard.type('mine ')
  await page.evaluate(() => (window.__files['src/login.ts'] = 'agent text'))
  await expect(page.getByText(en.editor.changed.replace('{{name}}', 'login.ts'))).toBeVisible()
  await page.getByTestId('pane').getByRole('button', { name: en.editor.compare }).click()
  await expect(page.locator('.monaco-diff-editor')).toContainText('agent')
  await page.keyboard.press('Escape')
  // The tab doesn't close over unsaved text without asking.
  await page.getByRole('button', { name: 'Close login.ts' }).click()
  await page.getByRole('button', { name: en.common.cancel }).click()
  await page.getByRole('button', { name: en.editor.reload }).click()
  await expect(lines).toContainText('agent text')
  await expect(page.getByText(en.editor.changed.replace('{{name}}', 'login.ts'))).toHaveCount(0)
  await lines.click()
  await page.keyboard.press('Control+z')
  await expect(lines).toContainText('mine')
})

test('in the light theme the editor takes the light background', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nexum.theme', 'light'))
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.files)
  await page.getByRole('button', { name: 'src', exact: true }).click()
  await page.getByText('login.ts').click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('login')
  const bg = await page.evaluate(
    () => getComputedStyle(document.querySelector('.monaco-editor-background')!).backgroundColor
  )
  expect(bg).toBe('rgb(255, 255, 255)')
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

test('a Markdown file opens formatted: math, coloured code, project images, links outside', async ({
  page
}) => {
  const errors: string[] = []
  const external: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('request', (r) => {
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(r.url()) && r.url().startsWith('http')) {
      external.push(r.url())
    }
  })
  await page.goto('/e2e/index.html')
  await page.getByText(session.title).first().click()
  await openTool(page, en.changes.files)
  await page.getByText('README.md').click()
  const doc = page.locator('.rich-markdown-editor')
  await expect(doc.getByRole('heading', { name: 'demo-app' })).toBeVisible()
  await expect(page.getByRole('radio', { name: en.changes.richEditor })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(doc.locator('table')).toContainText('Runs the app')
  await expect(doc.locator('ul[data-type="taskList"] li')).toHaveCount(2)
  // KaTeX drew the formula.
  await expect(doc.locator('.katex')).toBeVisible()
  // The shared highlighter coloured the code block.
  await expect(doc.locator('pre .code-hl').first()).toBeAttached()
  // The project image came through the backend as a blob; the remote one wasn't fetched.
  await expect(doc.locator('img[alt="logo"]')).toHaveAttribute('src', /^blob:/)
  expect(
    await doc.locator('img[alt="logo"]').evaluate((i: HTMLImageElement) => i.naturalWidth)
  ).toBe(1)
  await expect(doc.locator('.markdown-image', { hasText: 'remote' })).toBeVisible()
  await expect(doc.locator('img[alt="remote"]')).toHaveCount(0)
  // A web link opens outside the app, with Ctrl (⌘) held: a plain click puts the caret in it.
  // Sent as an event: Chromium on a Mac turns a Ctrl click into a right click.
  await doc.getByRole('link', { name: 'the notes' }).dispatchEvent('click', { ctrlKey: true })
  await expect
    .poll(() =>
      page.evaluate(() => window.__ipc.filter((c) => c.cmd === 'open_link').map((c) => c.args))
    )
    .toEqual([{ url: 'https://example.com/notes' }])
  // Source shows the same file in Monaco.
  await page.getByRole('radio', { name: en.changes.source }).click()
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('# demo-app')
  // Open Markdown Preview: its own tab, drawn by react-markdown with Orca's preview CSS.
  await page.getByRole('button', { name: en.changes.openMarkdownPreview }).click()
  const preview = page.locator('.markdown-preview')
  await expect(preview.getByRole('heading', { name: 'demo-app' })).toBeVisible()
  // The new tab scrolls into view when the strip overflows: its start shows in the strip.
  const newTab = page.getByRole('tab', {
    name: en.changes.previewOf.replace('{{name}}', 'README.md')
  })
  await expect
    .poll(() =>
      newTab.evaluate((t) => {
        const strip = t.closest('[role="tablist"]')!.getBoundingClientRect()
        const left = t.getBoundingClientRect().left
        // Up to a pixel of slack: fractional text widths leave sub-pixel offsets.
        return left >= strip.left - 1 && left < strip.right
      })
    )
    .toBe(true)
  await expect(preview.locator('.katex')).toBeVisible()
  await expect(preview.locator('pre .code-hl').first()).toBeAttached()
  await expect(preview.locator('table')).toContainText('Runs the app')
  await expect(preview.locator('img[alt="logo"]')).toHaveAttribute('src', /^blob:/)
  await expect(preview.locator('img[alt="remote"]')).toHaveCount(0)
  // The Contents panel lists the headings.
  await page.getByRole('button', { name: en.changes.tableOfContents }).click()
  await expect(
    page.getByRole('navigation', { name: en.changes.tableOfContents }).getByRole('button', {
      name: 'demo-app'
    })
  ).toBeVisible()
  expect(external).toEqual([])
  expect(errors).toEqual([])
})
