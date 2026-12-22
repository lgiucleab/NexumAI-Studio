/** Tests for Nexum's side of the MCP Apps protocol. */
import { expect, test, vi } from 'vitest'
import { createHost, toolResult, type HostContext } from './host'

/** What the host sends, as far as the tests look. */
type Sent = {
  id?: number
  method?: string
  params?: unknown
  result?: unknown
  error?: { code: number }
}

/** A host and what it sent. */
function setup(over: Partial<Parameters<typeof createHost>[0]> = {}) {
  const sent: Sent[] = []
  const context: HostContext = {
    theme: 'dark',
    styles: { variables: {} },
    displayMode: 'inline',
    availableDisplayModes: ['inline', 'fullscreen'],
    platform: 'desktop',
    locale: 'en',
    timeZone: 'UTC'
  }
  const options = {
    post: (m: unknown) => void sent.push(m as Sent),
    context: () => ({ ...context }),
    input: { days: 7 },
    result: [{ type: 'text', text: 'drawn' }],
    callTool: vi.fn(async () => 'ok'),
    readResource: vi.fn(async () => ({ contents: [] })),
    openLink: vi.fn(async () => {}),
    onHeight: vi.fn(),
    setMode: vi.fn((full: boolean) => void (context.displayMode = full ? 'fullscreen' : 'inline')),
    ...over
  }
  const host = createHost(options)
  const say = (m: Record<string, unknown>) => host.receive({ jsonrpc: '2.0', ...m })
  return { host, say, sent, options, context }
}
const settle = () => new Promise((r) => setTimeout(r))

test('the page gets its call once, after it said it is ready', () => {
  const { say, sent } = setup()
  say({ id: 1, method: 'ui/initialize' })
  expect(sent).toHaveLength(1)
  say({ method: 'ui/notifications/initialized' })
  say({ method: 'ui/notifications/initialized' })
  expect(sent.slice(1).map((m) => [m.method, m.params])).toEqual([
    ['ui/notifications/tool-input', { arguments: { days: 7 } }],
    ['ui/notifications/tool-result', { content: [{ type: 'text', text: 'drawn' }] }]
  ])
})

test('anything but a small, well-formed request does nothing', async () => {
  const { host, say, sent, options } = setup()
  host.receive('hello')
  host.receive({ id: 1, method: 'tools/call', params: { name: 'x' } })
  say({ id: 2, method: 'tools/call', params: { name: 'x', arguments: 'rm' } })
  say({ id: 3, method: 'tools/call', params: { name: 'x', arguments: { a: 'x'.repeat(300_000) } } })
  say({ id: 4, method: 'ui/open-link', params: { url: 'file:///etc/passwd' } })
  say({ id: 5, method: 'ui/message', params: {} })
  await settle()
  expect(sent.map((m) => [m.id, m.error?.code])).toEqual([
    [2, -32602],
    [3, -32600],
    [4, -32602],
    [5, -32601]
  ])
  expect(options.callTool).not.toHaveBeenCalled()
  expect(options.openLink).not.toHaveBeenCalled()
})

test('a shared reference that JSON would blow up is refused quickly', () => {
  const { say, sent } = setup()
  let bomb: unknown = 'x'.repeat(100)
  for (let i = 0; i < 40; i++) {
    bomb = [bomb, bomb]
  }
  say({ id: 1, method: 'tools/call', params: { name: 'x', arguments: { bomb } } })
  expect(sent[0].error?.code).toBe(-32600)
})

test('only so many requests run at once, and a stopped host stays silent', async () => {
  const { host, say, sent } = setup({ callTool: () => new Promise(() => {}) })
  for (let i = 0; i < 17; i++) {
    say({ id: i, method: 'tools/call', params: { name: 'x' } })
  }
  expect(sent).toMatchObject([{ id: 16, error: { code: -32000 } }])
  host.dispose()
  say({ id: 99, method: 'ping' })
  expect(sent).toHaveLength(1)
})

test('the page hears of a new display mode', () => {
  const { host, say, sent } = setup()
  say({ id: 1, method: 'ui/initialize' })
  say({ method: 'ui/notifications/initialized' })
  say({ id: 2, method: 'ui/request-display-mode', params: { mode: 'pip' } })
  expect(sent.at(-1)?.result).toEqual({ mode: 'inline' })
  say({ id: 3, method: 'ui/request-display-mode', params: { mode: 'fullscreen' } })
  expect(sent.at(-1)?.result).toEqual({ mode: 'fullscreen' })
  host.refresh()
  host.refresh()
  const heard = sent.filter((m) => m.method === 'ui/notifications/host-context-changed')
  expect(heard).toHaveLength(1)
})

test('a result keeps only what MCP defines', () => {
  expect(toolResult('hi')).toEqual({ content: [{ type: 'text', text: 'hi' }] })
  expect(
    toolResult({
      content: [{ type: 'text', text: 'a' }, { type: 'tool_reference' }],
      structuredContent: { a: 1 },
      other: true
    })
  ).toEqual({ content: [{ type: 'text', text: 'a' }], structuredContent: { a: 1 } })
})
