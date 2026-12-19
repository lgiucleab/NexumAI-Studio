/**
 * The app's real Content Security Policy (from tauri.conf.json) in Chromium, as WebView2 enforces it:
 * WebAssembly compiles (tree-sitter, the highlighter, pdf.js, HEIC), JavaScript eval stays refused.
 */
import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')) as {
  app: { security: { csp: string } }
}

/** The page's own script, so the CSP judges it (Playwright's `evaluate` is exempt from eval rules). */
const PROBE = `
WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])).then(
  () => { window.wasm = 'compiled' },
  (e) => { window.wasm = String(e) }
)
try { new Function('return 1')(); window.evaluated = 'ran' } catch { window.evaluated = 'refused' }
`

test('the CSP lets WebAssembly compile and still refuses eval', async ({ page }) => {
  const csp = conf.app.security.csp
  await page.route('http://csp.test/**', (route) =>
    route.request().url().endsWith('/probe.js')
      ? route.fulfill({ status: 200, contentType: 'text/javascript', body: PROBE })
      : route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/html', 'content-security-policy': csp },
          body: '<script src="/probe.js"></script>'
        })
  )
  await page.goto('http://csp.test/')
  await page.waitForFunction(() => 'wasm' in window && 'evaluated' in window)
  const result = await page.evaluate(() => {
    const w = window as unknown as { wasm: string; evaluated: string }
    return { wasm: w.wasm, evaluated: w.evaluated }
  })
  expect(result).toEqual({ wasm: 'compiled', evaluated: 'refused' })
})
