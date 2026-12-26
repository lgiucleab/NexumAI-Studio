/** The mocked backend's MCP servers: two in the list, and one the user set up in Claude Code. */
import type { ItemsPage, MarketItem, McpPlace, McpSetup, SharedServer } from '../../src/lib/api'

const item = (name: string, description: string, health: MarketItem['health']): MarketItem => ({
  id: name,
  name,
  description,
  kinds: { plugin: false, skill: false, connector: true },
  source: 'mcp',
  version: null,
  author: null,
  hooks: false,
  setup: false,
  popularity: null,
  updated: null,
  url: null,
  installed: true,
  enabled: null,
  verbs: [],
  health
})

/** A skill in a folder of its own. */
const notes: MarketItem = {
  ...item('release-notes', 'Writes the release notes from the commits', undefined),
  id: 'skill:release-notes',
  kinds: { plugin: false, skill: true, connector: false },
  source: 'skills',
  enabled: true,
  verbs: ['disable', 'openFolder']
}

let servers: SharedServer[] | null = null

/** The list; its two servers are on for the first account. */
const list = () =>
  (servers ??= [
    {
      setup: { name: 'linear', target: 'https://mcp.linear.app/mcp', keys: [] },
      places: [{ accountId: 'acc-1', projectId: null }],
      missing: []
    },
    {
      setup: { name: 'docs', target: 'npx -y docs-server', keys: ['DOCS_TOKEN'] },
      places: [{ accountId: 'acc-1', projectId: null }],
      missing: ['DOCS_TOKEN']
    }
  ])

export const mcpServerReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  mcp_servers_list: list,
  mcp_servers_known: () => [
    ['linear', 'https://mcp.linear.app/mcp'],
    ['notion', 'https://mcp.notion.com/mcp']
  ],
  mcp_servers_save: (args) => {
    const { setup, places } = args as { setup: McpSetup; places: McpPlace[] }
    // An address that never answers, for the failure in the dialog.
    if (setup.target.includes('refused')) {
      return places.map((p) => ({
        accountId: p.accountId,
        ok: false,
        message: 'already exists in user config',
        shownCommand: null
      }))
    }
    servers = [...list().filter((s) => s.setup.name !== setup.name), { setup, places, missing: [] }]
    return []
  },
  mcp_servers_remove: ({ name }) => {
    servers = list().filter((s) => s.setup.name !== name)
    return []
  },
  market_items: (): ItemsPage => ({
    items: [
      item('linear', 'HTTP · https://mcp.linear.app', 'needsSignIn'),
      item('docs', 'stdio · npx', 'works'),
      item('postgres', 'stdio · npx', 'failed'),
      notes
    ],
    total: 4,
    catalog: null,
    cliMissing: false
  }),
  market_sync_get: () => false,
  market_synced: () => [],
  market_details: () => ({ item: notes, installFlow: 'direct' })
}
