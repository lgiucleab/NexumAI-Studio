/**
 * Nexum's side of the MCP Apps protocol (SEP-1865): JSON-RPC with the page in the sealed frame.
 * The page is untrusted: every message is checked, sized and counted here, and what it can ask
 * for is only what `Options` offers.
 * Ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { jsonFits } from './jsonBudget'

/** The protocol version Nexum speaks. */
const VERSION = '2026-01-26'
const MAX_MESSAGE = 256 * 1024
const MAX_PENDING = 16
/** The content blocks MCP defines; another kind makes a page's library refuse the whole result. */
const BLOCKS = new Set(['text', 'image', 'audio', 'resource_link', 'resource'])

type Id = string | number
type Params = Record<string, unknown>

/** What the page is told of where it runs. */
export type HostContext = {
  theme: 'light' | 'dark'
  styles: { variables: Record<string, string> }
  displayMode: 'inline' | 'fullscreen'
  availableDisplayModes: string[]
  platform: 'desktop'
  locale: string
  timeZone: string
  toolInfo?: { tool: unknown }
}

/** What the page can have done, each on the user's terms. */
type Options = {
  post: (message: unknown) => void
  context: () => HostContext
  input: unknown
  result: unknown
  callTool: (name: string, args: Params) => Promise<unknown>
  readResource: (uri: string) => Promise<unknown>
  openLink: (url: string) => Promise<void>
  onHeight: (height: number) => void
  /** Shows the page over the whole window or in place; answers with the mode it is in. */
  setMode: (full: boolean) => void
}

const isRecord = (v: unknown): v is Params =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** A tool's answer as MCP defines it, from what a CLI reports: the whole answer or its content. */
export function toolResult(value: unknown): Params {
  if (typeof value === 'string') {
    return { content: [{ type: 'text', text: value }] }
  }
  if (Array.isArray(value)) {
    return { content: value.filter((b) => isRecord(b) && BLOCKS.has(String(b.type))) }
  }
  if (!isRecord(value)) {
    return { content: [] }
  }
  return {
    ...toolResult(value.content ?? []),
    ...(isRecord(value.structuredContent) ? { structuredContent: value.structuredContent } : {}),
    ...(value.isError === true ? { isError: true } : {}),
    ...(isRecord(value._meta) ? { _meta: value._meta } : {})
  }
}

/** Answers one page until `dispose`. */
export function createHost(o: Options) {
  let started = false
  let disposed = false
  let pending = 0
  let told = ''

  const post = (message: Params) => {
    if (!disposed) {
      o.post({ jsonrpc: '2.0', ...message })
    }
  }
  const fail = (id: Id, code: number, message: string) => post({ id, error: { code, message } })

  /** Runs what the page asked for and answers it. */
  const answer = (id: Id, run: () => Promise<unknown>) => {
    if (pending >= MAX_PENDING) {
      fail(id, -32000, 'Too many requests in flight.')
      return
    }
    pending++
    run()
      .then(
        (result) => post({ id, result: result ?? {} }),
        (e: unknown) => {
          const text = isRecord(e) || e instanceof Error ? (e as { message?: unknown }).message : ''
          fail(id, -32000, typeof text === 'string' && text ? text : 'Request failed.')
        }
      )
      .finally(() => pending--)
  }

  /** One request. */
  const request = (id: Id, method: string, p: Params) => {
    switch (method) {
      case 'ui/initialize': {
        const context = o.context()
        told = JSON.stringify(context)
        post({
          id,
          result: {
            protocolVersion: VERSION,
            hostInfo: { name: 'nexumai-studio', version: '1' },
            hostCapabilities: { openLinks: {}, serverTools: {}, serverResources: {} },
            hostContext: context
          }
        })
        return
      }
      case 'ping':
        post({ id, result: {} })
        return
      case 'tools/call': {
        const args = p.arguments ?? {}
        if (typeof p.name !== 'string' || !p.name.trim() || !isRecord(args)) {
          fail(id, -32602, 'tools/call needs a tool name and object arguments.')
          return
        }
        const { name } = p
        answer(id, async () => toolResult(await o.callTool(name, args)))
        return
      }
      case 'resources/read': {
        const { uri } = p
        if (typeof uri !== 'string' || !uri.trim()) {
          fail(id, -32602, 'resources/read needs a uri.')
          return
        }
        answer(id, () => o.readResource(uri))
        return
      }
      case 'ui/open-link': {
        const { url } = p
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
          fail(id, -32602, 'Only http(s) links can be opened.')
          return
        }
        answer(id, () => o.openLink(url))
        return
      }
      case 'ui/request-display-mode': {
        // An unknown mode keeps the current one, as the protocol says.
        if (o.context().availableDisplayModes.includes(String(p.mode))) {
          o.setMode(p.mode === 'fullscreen')
        }
        post({ id, result: { mode: o.context().displayMode } })
        return
      }
      default:
        fail(id, -32601, `Method not found: ${method}`)
    }
  }

  return {
    /** One message from the page. */
    receive(data: unknown) {
      if (
        disposed ||
        !isRecord(data) ||
        data.jsonrpc !== '2.0' ||
        typeof data.method !== 'string'
      ) {
        return
      }
      const id = typeof data.id === 'string' || typeof data.id === 'number' ? data.id : undefined
      let message: unknown
      try {
        message = jsonFits(data, MAX_MESSAGE) ? JSON.parse(JSON.stringify(data)) : undefined
      } catch {
        // Not JSON (a cycle, a BigInt): refused like one that is too large.
      }
      if (!isRecord(message)) {
        if (id !== undefined) {
          fail(id, -32600, 'Message too large, or not JSON.')
        }
        return
      }
      const params = isRecord(message.params) ? message.params : {}
      if (id !== undefined) {
        request(id, data.method, params)
      } else if (data.method === 'ui/notifications/initialized' && !started) {
        started = true
        const args = isRecord(o.input) ? o.input : {}
        post({ method: 'ui/notifications/tool-input', params: { arguments: args } })
        post({ method: 'ui/notifications/tool-result', params: toolResult(o.result) })
      } else if (
        data.method === 'ui/notifications/size-changed' &&
        typeof params.height === 'number'
      ) {
        o.onHeight(params.height)
      }
    },
    /** Tells the page when the theme or the display mode changed. */
    refresh() {
      const context = o.context()
      const now = JSON.stringify(context)
      if (started && now !== told) {
        told = now
        post({ method: 'ui/notifications/host-context-changed', params: context })
      }
    },
    /** Stops answering. */
    dispose() {
      disposed = true
    }
  }
}
