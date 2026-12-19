/**
 * Test helper: lets the pierre highlighter load its WASM in Vitest, where `fetch` of a bundled
 * file URL has no server behind it. The bytes come from node_modules, as the app's bundle has them.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { vi } from 'vitest'

/** Answers the highlighter's WASM fetch with the package's file; other fetches fail. */
export function servePierreWasm(): void {
  const wasm = readFileSync(
    createRequire(import.meta.url).resolve('@pierre/highlights/highlights.wasm')
  )
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('highlights')) {
      throw new Error(`unexpected fetch: ${url}`)
    }
    return new Response(wasm, { headers: { 'content-type': 'application/wasm' } })
  })
}
