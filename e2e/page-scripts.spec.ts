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
