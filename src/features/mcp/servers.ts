/**
 * Settings → Connections (Phase 4 §6.7.3): what each agent's CLI can't do for a server, and what
 * the user then adds by hand. Mirrors `src-tauri/src/mcp_servers/args.rs`, which refuses the same.
 */
import type { ClientKind, McpPlace, McpSetup } from '../../lib/api'

/** The agents whose CLI adds a server itself. */
export const MCP_CLIENTS: ClientKind[] = ['claude', 'codex', 'gemini', 'open_code']

/** Why Nexum can't switch a server on for an agent. */
export type Limit = 'byHand' | 'noProjects'

/** Whether the server is an address, not a command. */
export const isAddress = (setup: McpSetup) => setup.target.includes('://')

/** The words of a command, near enough to look for numbers and to show; the backend splits it itself. */
const words = (line: string) =>
  [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3])

/** Whether a CLI's argument parser would take `word` for a number. */
const isNumber = (word: string) => word.trim() !== '' && !Number.isNaN(Number(word))

/** What keeps `client` from having the server; null when nothing does. */
export function limitOf(client: ClientKind, setup: McpSetup, someProjects: boolean): Limit | null {
  if (!MCP_CLIENTS.includes(client)) {
    return 'byHand'
  }
  if (!isAddress(setup)) {
    const numbers = words(setup.target).filter(isNumber)
    if (
      (client === 'codex' && setup.keys.length > 0) ||
      (client === 'open_code' && numbers.length > 0) ||
      (client === 'gemini' && numbers.some((n) => String(Number(n)) !== n || !/^\d+$/.test(n)))
    ) {
      return 'byHand'
    }
  }
  return someProjects && client !== 'claude' ? 'noProjects' : null
}

/** The lines the user puts into the agent's own settings. */
export function byHand(client: ClientKind, { name, target, keys }: McpSetup): string {
  const [command = '', ...args] = words(target)
  const url = target.includes('://')
  if (client === 'codex') {
    return [
      `[mcp_servers.${name}]`,
      `command = ${JSON.stringify(command)}`,
      `args = ${JSON.stringify(args)}`,
      `env_vars = ${JSON.stringify(keys)}`
    ].join('\n')
  }
  if (client === 'open_code') {
    const environment = Object.fromEntries(keys.map((k) => [k, `{env:${k}}`]))
    const server = { type: 'local', command: [command, ...args], enabled: true, environment }
    return JSON.stringify({ mcp: { [name]: server } }, null, 2)
  }
  const value = (key: string) => (client === 'gemini' ? `$${key}` : `\${${key}}`)
  const server = url
    ? {
        type: 'http',
        url: target,
        ...(keys[0] && { headers: { Authorization: `Bearer ${value(keys[0])}` } })
      }
    : { command, args, env: Object.fromEntries(keys.map((k) => [k, value(k)])) }
  return JSON.stringify({ mcpServers: { [name]: server } }, null, 2)
}

/** Every account in every project ticked; `projects` null means all of them. */
export const placesOf = (accounts: string[], projects: string[] | null): McpPlace[] =>
  accounts.flatMap((accountId) =>
    (projects ?? [null]).map((projectId) => ({ accountId, projectId }))
  )
