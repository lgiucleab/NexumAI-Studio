/** Tests for the terminal setup: WebGL falls back to the DOM renderer, addons load, ligatures gate. */
import { Terminal } from '@xterm/xterm'
import { expect, test, vi } from 'vitest'
import { attachWebgl, hasLigatures, setupTerminal } from './setup'

/** The handler the web-links addon was made with. */
let linkHandler: ((e: MouseEvent, uri: string) => void) | undefined
vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class {
    constructor(fn: typeof linkHandler) {
      linkHandler = fn
    }
    activate() {}
    dispose() {}
  }
}))
const opened: string[] = []
vi.mock('../api', () => ({ openLink: async (url: string) => void opened.push(url) }))

/** A terminal stand-in that records the addons it was given. */
function fakeTerm() {
  return {
    loaded: [] as unknown[],
    loadAddon(a: unknown) {
      this.loaded.push(a)
    }
  }
}

test('WebGL that fails to start leaves the DOM renderer, with nothing loaded', () => {
  const term = fakeTerm()
  const Failing = class {
    constructor() {
      throw new Error('no WebGL2 context')
    }
  }
  const fellBack = vi.fn()
  expect(attachWebgl(term as never, Failing as never, fellBack)).toBe('dom')
  expect(term.loaded).toEqual([])
  expect(fellBack).toHaveBeenCalledOnce()
})

test('WebGL that throws while loading is disposed and falls back', () => {
  const disposed = vi.fn()
  const term = {
    loadAddon() {
      throw new Error('context creation failed')
    }
  }
  const Addon = class {
    onContextLoss() {
      return { dispose() {} }
    }
    dispose = disposed
  }
  expect(attachWebgl(term as never, Addon as never, () => {})).toBe('dom')
  expect(disposed).toHaveBeenCalledOnce()
})

test('a lost WebGL context disposes the addon and falls back to the DOM renderer', () => {
  const term = fakeTerm()
  let lose = () => {}
  const disposed = vi.fn()
  const Addon = class {
    onContextLoss(fn: () => void) {
      lose = fn
      return { dispose() {} }
    }
    dispose = disposed
  }
  const fellBack = vi.fn()
  expect(attachWebgl(term as never, Addon as never, fellBack)).toBe('webgl')
  expect(term.loaded).toHaveLength(1)
  lose()
  expect(disposed).toHaveBeenCalledOnce()
  expect(fellBack).toHaveBeenCalledOnce()
})

test('setup turns on Unicode 11 widths and loads search and serialize', async () => {
  const term = new Terminal({ allowProposedApi: true })
  const { search, serialize } = await setupTerminal(term, { webgl: false })
  expect(term.unicode.activeVersion).toBe('11')
  expect(search).toBeDefined()
  term.write('hello')
  await new Promise<void>((done) => term.write('', done))
  expect(serialize.serialize()).toContain('hello')
  term.dispose()
})

test('ligatures only for a font that has them', () => {
  expect(hasLigatures("'JetBrains Mono', ui-monospace, monospace")).toBe(true)
  expect(hasLigatures('Fira Code, monospace')).toBe(true)
  expect(hasLigatures('Menlo, monospace')).toBe(false)
  expect(hasLigatures(undefined)).toBe(false)
})

test("a link click goes to the caller's handler, else to the system browser", async () => {
  const term = new Terminal({ allowProposedApi: true })
  const seen: string[] = []
  await setupTerminal(term, { webgl: false, onLink: (_e, uri) => seen.push(uri) })
  linkHandler!(new MouseEvent('click'), 'https://a.dev/')
  expect(seen).toEqual(['https://a.dev/'])
  await setupTerminal(term, { webgl: false })
  linkHandler!(new MouseEvent('click'), 'https://b.dev/')
  expect(opened).toEqual(['https://b.dev/'])
  term.dispose()
})
