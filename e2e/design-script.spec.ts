/** Design Mode's script inside web pages, in a real engine (native web views can't be driven here). */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const DESIGN = readFileSync('src-tauri/src/browser/design.js', 'utf8')
type Element = {
  tag: string
  selector: string
  name: string
  text: string
  html: string
  components: string
  source: string
  styles: [string, string][]
  rect: { x: number; y: number; width: number; height: number }
}
type Answer = { seq: number; escaped: boolean; width: number; elements: Element[] | null }
/** Runs one step in the page, as the backend does. */
const step = (page: Page, name: string, seen = -1, pins: string[] = []) =>
  page.evaluate(
    `(${DESIGN})(${JSON.stringify(name)}, ${seen}, ${JSON.stringify(pins)})`
  ) as Promise<Answer>
/** The chosen elements' selectors. */
const chosen = async (page: Page) => (await step(page, 'look')).elements?.map((e) => e.selector)

const PRICING = `<style>.buy { color: rgb(1, 2, 3) }</style>
  <main><h1>Pricing</h1>
  <form onsubmit="window.sent = true; return false"><button class="buy css-1x2y3z" onclick="window.bought = true"><b>Start</b> trial</button></form>
  <ul><li>One</li><li>Two</li></ul></main>`

test('a click picks the element, and the page never gets it', async ({ page }) => {
  await page.setContent(PRICING)
  expect(await step(page, 'look', 0)).toMatchObject({ seq: 0, escaped: false, elements: null })
  await page.click('b')
  const first = await step(page, 'look', 0)
  expect(first.seq).toBe(1)
  expect(first.elements?.[0]).toMatchObject({ tag: 'b', text: 'Start' })
  // Told once: nothing new until another pick.
  expect((await step(page, 'look', 1)).elements).toBeNull()
  const [button] = (await step(page, 'parent')).elements!
  expect(button).toMatchObject({ tag: 'button', selector: 'button.buy', name: 'Start trial' })
  expect(button.styles).toContainEqual(['color', 'rgb(1, 2, 3)'])
  expect(button.html).toBe('<button class="buy css-1x2y3z"><b>Start</b> trial</button>')
  expect(button.rect.width).toBeGreaterThan(10)
  // Back down the way it came.
  expect((await step(page, 'child')).elements![0].tag).toBe('b')
  expect(await page.evaluate('[!!window.bought, !!window.sent]')).toEqual([false, false])
})

test('the next click replaces the element, unless it is asked to be added', async ({ page }) => {
  await page.setContent(PRICING)
  await step(page, 'look')
  await page.click('h1')
  await page.click('li >> nth=1')
  expect(await chosen(page)).toEqual(['li:nth-of-type(2)'])
  await step(page, 'more')
  await page.click('h1')
  await page.click('li >> nth=0', { modifiers: ['Shift'] })
  expect(await chosen(page)).toEqual(['li:nth-of-type(2)', 'h1', 'li:nth-of-type(1)'])
  await step(page, 'clear')
  expect(await chosen(page)).toEqual([])
})

test('nothing secret leaves the page with its HTML', async ({ page }) => {
  await page.setContent(`<div id="box" style="padding: 20px" data-csrf="abc123" onclick="steal()">
    <input name="user" value="lucia"><input type="hidden" name="session_id" value="s3cr3t">
    <a href="https://a.com/x?access_token=t0k3n#frag">go</a><script>var k = 'inline'</script>
    <img src="data:image/png;base64,AAAA"></div>`)
  await step(page, 'look')
  await page.click('#box', { position: { x: 1, y: 1 } })
  const [box] = (await step(page, 'look')).elements!
  expect(box.selector).toBe('div#box')
  for (const secret of ['abc123', 's3cr3t', 't0k3n', 'lucia', 'inline', 'steal', 'AAAA']) {
    expect(box.html).not.toContain(secret)
  }
  expect(box.html).toContain('<a href="https://a.com/x">go</a>')
})

test('a huge element is cut, not copied whole', async ({ page }) => {
  await page.setContent(`<div id="all">${'<p>line of text</p>'.repeat(20_000)}</div>`)
  await step(page, 'look')
  await page.click('p >> nth=0')
  const [all] = (await step(page, 'parent')).elements!
  expect(all.selector).toBe('div#all')
  expect(all.html.length).toBeLessThan(5000)
  expect(all.text.length).toBeLessThan(400)
})

test('an element of a web component is found again by its selector', async ({ page }) => {
  await page.setContent('<x-card id="card"></x-card>')
  await page.evaluate(() => {
    const root = document.querySelector('x-card')!.attachShadow({ mode: 'open' })
    root.innerHTML = '<button class="go">Go</button>'
  })
  await step(page, 'look')
  await page.click('button')
  expect(await chosen(page)).toEqual(['x-card#card >>> button.go'])
})

test('Esc is told, and stopping leaves the page as it was', async ({ page }) => {
  await page.setContent(PRICING)
  const before = await page.evaluate('document.documentElement.outerHTML')
  await step(page, 'look', -1, ['h1', 'li:nth-of-type(2)', 'gone', '((('])
  expect(await page.evaluate('document.documentElement.outerHTML')).not.toBe(before)
  await page.keyboard.press('Escape')
  expect((await step(page, 'look')).escaped).toBe(true)
  await step(page, 'stop')
  expect(await page.evaluate('document.documentElement.outerHTML')).toBe(before)
  await page.click('button')
  expect(await page.evaluate('window.bought')).toBe(true)
})

test('on a dev server React says which file and line an element is from', async ({ page }) => {
  // One line of output, whose column 5 comes from line 42 of the source: "KAyCA" is
  // +5 columns, the same source, +41 lines, +0 columns.
  const map = { version: 3, sources: ['Pricing.tsx'], mappings: ';KAyCA' }
  const inline = Buffer.from(JSON.stringify(map)).toString('base64')
  await page.route('http://localhost:5999/**', (route) =>
    route.fulfill(
      route.request().url().includes('.tsx')
        ? {
            contentType: 'text/javascript',
            body: `a\nb\n//# sourceMappingURL=data:application/json;base64,${inline}`
          }
        : { contentType: 'text/html', body: '<button>Buy</button>' }
    )
  )
  await page.goto('http://localhost:5999/')
  await page.evaluate(() => {
    const at = 'http://localhost:5999'
    const stack = `Error\n at jsxDEV (${at}/node_modules/.vite/deps/react.js:1:1)\n at Pricing (${at}/src/pages/Pricing.tsx?t=1:2:9)`
    const fiber = {
      type: 'button',
      _debugStack: { stack },
      return: { type: function PricingPage() {}, return: null }
    }
    Object.assign(document.querySelector('button')!, { __reactFiber$abc: fiber })
  })
  await step(page, 'look')
  await page.click('button')
  await expect
    .poll(async () => (await step(page, 'look')).elements?.[0])
    .toMatchObject({ source: 'src/pages/Pricing.tsx:42', components: '<PricingPage>' })
})
