/** Tests for "Run on" (Phase 4 §6.8.4): picking a host, its folder and account, and what is sent. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { mockIPC } from '@tauri-apps/api/mocks'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { Account, GitStatus, HostRow } from '../../lib/api'

const HOST = '0198c5a2-7c1e-7000-8000-0123456789ab'
const there = (id: string, client: Account['client']): Account => ({
  id,
  client,
  name: 'build-box',
  color: '#8b8b8b',
  configDir: `/nexum-ssh/${HOST}`,
  icon: null,
  createdAt: 1
})
const signedIn = { signedIn: true, method: null }
const calls: Record<string, unknown[]> = {}
/** A command that remembers what it was given. */
const heard =
  (name: string, reply: unknown) =>
  async (...args: unknown[]) => {
    calls[name] = args
    if (reply instanceof Error) {
      throw { code: 'ssh.folder', message: 'x' }
    }
    return reply
  }
let saved: unknown = '/home/me/code/app'
vi.mock('../../lib/api', async (original) => ({
  ...(await original<object>()),
  sshAccounts: async () => [
    { account: there('hc', 'claude'), status: signedIn },
    { account: there('hx', 'codex'), status: { ...signedIn, signedIn: false } }
  ],
  sshFolder: async () => null,
  sshSetFolder: (...a: unknown[]) => heard('folder', saved)(...a),
  sessionsCreateWorktree: (...a: unknown[]) => heard('create', new Promise(() => {}))(...a)
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState, accountOf, accountsBeside, draftHost } =
  await import('../../stores/app')
const { useHosts } = await import('../../stores/hosts')
const { account, project, session } = await import('../panes/testing')
const { RunOn } = await import('./RunOn')

const row = (id: string, name: string, state: HostRow['state']): HostRow => ({
  host: { id, host: name, name, inUse: true },
  address: null,
  through: null,
  state,
  helper: state === 'on' ? 'on' : null,
  running: 0,
  machine: null,
  error: null
})
const connect = vi.fn(async () => {})
const T = en.ssh

beforeEach(() => {
  // For the channel git's progress comes on.
  mockIPC(() => null)
  connect.mockClear()
  saved = '/home/me/code/app'
  useHosts.setState({
    list: [row(HOST, 'build-box', 'on'), row('h2', 'staging', 'off')],
    load: async () => {},
    connect
  })
  useApp.setState({
    ...initialState,
    projects: [project],
    accounts: [account],
    sessions: { p1: [] },
    git: { 'p:p1': { branch: 'main', hasCommits: true } as GitStatus },
    draft: { ...initialState.draft, accountId: 'a1', model: 'opus', useWorktree: true }
  })
})

/** Opens the list and picks the connected host. */
async function pickHost() {
  render(<RunOn projectId="p1" />)
  await userEvent.click(screen.getByRole('button', { name: `${T.runOn}: ${T.here}` }))
  await userEvent.click(screen.getByRole('button', { name: 'build-box' }))
}

test('a host is picked with the account signed in there, and the chat is made on it', async () => {
  await pickHost()
  await waitFor(() =>
    expect(draftHost(useApp.getState(), 'p1')).toEqual({ id: HOST, accountId: 'hc' })
  )
  expect(screen.getByText(T.signedInThere)).toBeInTheDocument()
  // The same CLI here and there: the model stays.
  expect(useApp.getState().draft).toMatchObject({ accountId: 'a1', model: 'opus' })
  await useApp.getState().send({ draftProjectId: 'p1' }, 'Fix it')
  expect(calls.create[0]).toMatchObject({
    host: HOST,
    accountId: 'hc',
    client: 'claude',
    useWorktree: true
  })
})

test('the folder there is saved, and a wrong one says so', async () => {
  await pickHost()
  const box = await screen.findByRole('textbox', { name: 'Folder on build-box' })
  await userEvent.type(box, '~/code/app{Enter}')
  expect(calls.folder).toEqual([HOST, 'p1', '~/code/app'])
  await waitFor(() => expect(box).toHaveValue('/home/me/code/app'))
  saved = new Error('not a repository')
  await userEvent.clear(box)
  await userEvent.type(box, 'nope{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.ssh.folder)
})

test('a host that is not connected is connected, and this computer undoes the pick', async () => {
  await pickHost()
  await userEvent.click(screen.getByRole('button', { name: 'staging' }))
  expect(connect).toHaveBeenCalledWith('h2')
  expect(draftHost(useApp.getState(), 'p1')?.id).toBe(HOST)
  await userEvent.click(screen.getByRole('button', { name: T.here }))
  expect(draftHost(useApp.getState(), 'p1')).toBeUndefined()
})

test('another CLI there drops the model picked for this one', async () => {
  await pickHost()
  await waitFor(() => expect(draftHost(useApp.getState(), 'p1')?.accountId).toBe('hc'))
  // Codex is not signed in there: it offers that, and can't be picked.
  expect(screen.getByRole('button', { name: 'Codex' })).toBeDisabled()
  expect(screen.getByRole('button', { name: en.accounts.signIn })).toBeInTheDocument()
  useApp.setState((s) => ({ status: { ...s.status, hx: signedIn } }))
  await userEvent.click(await screen.findByRole('button', { name: 'Codex' }))
  expect(draftHost(useApp.getState(), 'p1')?.accountId).toBe('hx')
  expect(useApp.getState().draft.model).toBeNull()
})

test('a chat on a host may only go on with the sign-ins of that host', () => {
  useApp.setState({
    hostAccounts: [
      there('hc', 'claude'),
      { ...there('o', 'codex'), configDir: `/nexum-ssh/${HOST.replace('b', 'c')}` }
    ],
    sessions: { p1: [session('s1', { accountId: 'hc' })] }
  })
  const s = useApp.getState()
  expect(accountOf(s, 'hc')?.name).toBe('build-box')
  expect(accountsBeside(s, 'hc').map((a) => a.id)).toEqual(['hc'])
  expect(accountsBeside(s, 'a1')).toBe(s.accounts)
})
