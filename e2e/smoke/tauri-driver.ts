/**
 * Native smoke test (Linux CI only, spec step 2.0): starts the real debug app
 * through tauri-driver's WebDriver server and checks its window opens with the
 * right title. Playwright covers the UI; this proves the bundle and the webview
 * start. Run: `bun e2e/smoke/tauri-driver.ts <path to the app binary>` while
 * `tauri-driver` listens on port 4444.
 */
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const DRIVER = 'http://127.0.0.1:4444'
const TITLE = 'NexumAI Studio'

/** One WebDriver call; throws with the driver's own words on failure. */
async function wd(method: string, path: string, body?: unknown): Promise<{ value: unknown }> {
  const res = await fetch(DRIVER + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const json = (await res.json()) as { value: unknown }
  if (!res.ok) {
    throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json.value)}`)
  }
  return json
}

const binary = process.argv[2]
if (!binary) {
  throw new Error('usage: bun e2e/smoke/tauri-driver.ts <app binary>')
}
const created = await wd('POST', '/session', {
  capabilities: { alwaysMatch: { 'tauri:options': { application: resolve(binary) } } }
})
const id = (created.value as { sessionId: string }).sessionId
try {
  // The page may still be loading when the session starts: give it a few seconds.
  let title = ''
  for (let i = 0; i < 20 && title !== TITLE; i++) {
    title = (await wd('GET', `/session/${id}/title`)).value as string
    if (title !== TITLE) {
      await sleep(500)
    }
  }
  if (title !== TITLE) {
    throw new Error(`window title is "${title}", expected "${TITLE}"`)
  }
  console.log(`ok: the window opened with the title "${title}"`)
} finally {
  await wd('DELETE', `/session/${id}`)
}
