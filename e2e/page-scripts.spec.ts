/** The scripts Nexum runs inside web pages, in a real engine (native web views can't be driven here). */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const FORM_TEXT = readFileSync('src-tauri/src/browser/form_text.js', 'utf8')
/** Whether the page may be freed. */
const check = (page: Page) => page.evaluate(FORM_TEXT)

test('a page holding text the user typed is never freed', async ({ page }) => {
  await page.setContent(`
    <input id="a" value="given"><textarea id="b"></textarea><input type="hidden" value="x">
    <input type="checkbox"><button>Go</button><iframe srcdoc="<input id='c'>"></iframe>`)
  expect(await check(page)).toBe('clean')
  await page.fill('#b', 'half a sentence')
  expect(await check(page)).toBe('typed')
  await page.fill('#b', '')
  await page.locator('#a').evaluate((el) => (el as HTMLInputElement).blur())
  expect(await check(page)).toBe('clean')
  await page.frameLocator('iframe').locator('#c').fill('in a frame')
  expect(await check(page)).toBe('typed')
})

test('text typed into a field a framework keeps in step is still seen', async ({ page }) => {
  // React writes every keystroke back as the default value, so the two never differ.
  await page.setContent(
    `<input id="a" oninput="this.defaultValue = this.value"><button id="z">z</button>`
  )
  await page.locator('#a').pressSequentially('hello')
  expect(await check(page)).toBe('typed')
  await page.locator('#z').focus()
  expect(await check(page)).toBe('typed')
})

test('an editor with text in it counts as typed', async ({ page }) => {
  await page.setContent('<div contenteditable></div>')
  expect(await check(page)).toBe('clean')
  await page.locator('div').pressSequentially('draft')
  expect(await check(page)).toBe('typed')
})

const FIND = readFileSync('src-tauri/src/browser/find.js', 'utf8')
/** Looks for `query`, at hit `at` or the first one in view, as the backend runs it. */
const find = (page: Page, query: string, at: number | null = null) =>
  page.evaluate(`(${FIND})(${JSON.stringify(query)}, ${at})`)
/** The texts marked under highlight `name`. */
const marked = (page: Page, name: string) =>
  page.evaluate((n) => [...(CSS.highlights.get(n) ?? [])].map((r) => String(r)), name)

test('find counts the hits a reader sees, across inline tags and line breaks', async ({ page }) => {
  await page.setContent(`
    <p>Start <b>tri</b>al. A 14-day
       TRIAL, cancel any time.</p><p>tri</p><p>al</p>
    <p style="display:none">trial</p><p style="visibility:hidden">trial</p>
    <script>const trial = 1</script><style>.trial{}</style>`)
  expect(await find(page, 'trial')).toEqual({ at: 0, total: 2 })
  expect(await marked(page, 'nexum-find')).toEqual(['trial', 'TRIAL'])
  expect(await marked(page, 'nexum-find-now')).toEqual(['trial'])
  expect(await find(page, 'trial', 1)).toEqual({ at: 1, total: 2 })
  expect(await marked(page, 'nexum-find-now')).toEqual(['TRIAL'])
  // Typed as one space, written as a line break.
  expect(await find(page, '14-day trial')).toEqual({ at: 0, total: 1 })
  // Nothing of the query is a pattern.
  expect(await find(page, '.*')).toEqual({ at: 0, total: 0 })
  expect(await marked(page, 'nexum-find')).toEqual([])
})

test('find starts at what is on screen, scrolls to a hit, and leaves nothing behind', async ({
  page
}) => {
  await page.setContent(
    `<p>one</p><div style="height:4000px"></div><p>one</p><div style="height:4000px"></div><p>one</p>`
  )
  await page.evaluate(() => scrollTo(0, 3000))
  expect(await find(page, 'one')).toEqual({ at: 1, total: 3 })
  expect(await find(page, 'one', 2)).toEqual({ at: 2, total: 3 })
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(6000)
  // A page that lost hits meanwhile gives the last one.
  expect(await find(page, 'one', 9)).toEqual({ at: 2, total: 3 })
  expect(await find(page, '')).toEqual({ at: 0, total: 0 })
  expect(
    await page.evaluate(() => [CSS.highlights.size, document.adoptedStyleSheets.length])
  ).toEqual([0, 0])
})

test('find gives up counting at a thousand', async ({ page }) => {
  await page.setContent(`<p>${'ab '.repeat(3000)}</p>`)
  expect(await find(page, 'ab')).toEqual({ at: 0, total: 1000 })
})
