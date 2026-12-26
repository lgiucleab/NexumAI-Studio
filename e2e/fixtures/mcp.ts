/** A chat's MCP servers for the tests of `/mcp` (Phase 4 §6.2.12). */
import type { McpServer } from '../../src/lib/api'

/** One server; signed-in, healthy ones have `tools`. */
const server = (name: string, status: McpServer['status'], tools: number | null = null) => ({
  name,
  status,
  tools,
  error: status === 'failed' ? 'connect ECONNREFUSED 127.0.0.1:5432' : null,
  can_sign_in: status === 'needs_auth',
  can_reconnect: status !== 'disabled',
  can_toggle: true
})

/** What the CLI answers. */
export const mcpReplies: Record<string, () => unknown> = {
  mcp_app_open: () => ({
    // The real one is a sealed scheme the backend serves; this page speaks the same protocol.
    url: '/e2e/fixtures/mcp-app.html',
    server: 'charts',
    definition: { name: 'draw' },
    input: { days: 7 },
    result: { content: [{ type: 'text', text: 'drawn' }], structuredContent: { rows: 3 } },
    border: true
  }),
  sessions_mcp_app: () => ({ content: [{ type: 'text', text: 'fresh rows' }] }),
  sessions_mcp: () => ({
    servers: [
      server('linear', 'connected', 24),
      server('figma', 'needs_auth'),
      server('postgres', 'failed'),
      server('notion', 'disabled')
    ],
    url: null
  })
}
