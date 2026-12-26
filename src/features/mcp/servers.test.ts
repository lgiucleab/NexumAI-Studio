/** What each agent's CLI can't do for an MCP server, and the lines shown instead. */
import { describe, expect, test } from 'vitest'
import type { McpSetup } from '../../lib/api'
import { byHand, limitOf, placesOf } from './servers'

const url: McpSetup = { name: 'docs', target: 'https://x.dev/mcp', keys: [] }
const command = (target: string, keys: string[] = []): McpSetup => ({ name: 'docs', target, keys })

describe('limitOf', () => {
  test('an address works everywhere a CLI adds servers', () => {
    expect(limitOf('codex', { ...url, keys: ['A'] }, false)).toBeNull()
    expect(limitOf('copilot', url, false)).toBe('byHand')
  })

  test('only Claude keeps a server to some projects', () => {
    expect(limitOf('claude', url, true)).toBeNull()
    expect(limitOf('gemini', url, true)).toBe('noProjects')
  })

  test('commands a CLI would write down wrong are left to the user', () => {
    expect(limitOf('codex', command('npx x', ['A']), false)).toBe('byHand')
    expect(limitOf('open_code', command('npx x --port 8080'), false)).toBe('byHand')
    expect(limitOf('gemini', command('npx x --port 8080'), false)).toBeNull()
    expect(limitOf('gemini', command('npx x 1e3'), false)).toBe('byHand')
    expect(limitOf('claude', command('npx x 1e3', ['A']), false)).toBeNull()
  })
})

describe('byHand', () => {
  test('names the key, never a value', () => {
    expect(byHand('codex', command('npx "my server"', ['A_KEY']))).toBe(
      '[mcp_servers.docs]\ncommand = "npx"\nargs = ["my server"]\nenv_vars = ["A_KEY"]'
    )
    expect(JSON.parse(byHand('copilot', { ...url, keys: ['A_KEY'] }))).toEqual({
      mcpServers: {
        docs: { type: 'http', url: url.target, headers: { Authorization: 'Bearer ${A_KEY}' } }
      }
    })
    expect(byHand('open_code', command('npx x 1', ['A_KEY']))).toContain('{env:A_KEY}')
  })
})

test('places: each account, everywhere or in each project', () => {
  expect(placesOf(['a', 'b'], null)).toEqual([
    { accountId: 'a', projectId: null },
    { accountId: 'b', projectId: null }
  ])
  expect(placesOf(['a'], ['p', 'q'])).toHaveLength(2)
  expect(placesOf(['a'], [])).toEqual([])
})
