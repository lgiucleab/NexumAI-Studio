/** Tests for Compare: the start dialog and the bar that sends to both chats. */
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Account, AgentEvent, Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { CompareBar, CompareHead } from './CompareBar'
import { CompareDialog, CompareItem } from './CompareDialog'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger
} from '../../components/ui/context-menu'

const acc = (id: string, name: string): Account => ({
  id,
  client: 'claude',
  name,
  color: '#d97757',
  configDir: null,
  icon: null,
  createdAt: 1
})
const log: unknown[][] = []

beforeEach(() => {
  log.length = 0
  useApp.setState({
    accounts: [acc('a1', 'Work'), acc('a2', 'Personal')],
    status: { a1: { signedIn: true, method: null }, a2: { signedIn: true, method: null } },
    sessions: { p1: [] },
    compare: { projectId: 'p1', ids: ['c1', 'c2'] },
    startCompare: async (...args: unknown[]) => {
      log.push(['start', ...args])
      return true
    },
    sendAll: async (text: string) => {
      log.push(['send', text])
    },
    stopAll: async () => {
      log.push(['stop'])
    },
    closeCompare: () => log.push(['close'])
  })
})

test('the dialog starts a compare on two accounts with the prompt', async () => {
  const close = vi.fn()
  // Any two agents, not only Claude.
  useApp.setState({ accounts: [acc('a1', 'Work'), { ...acc('a2', 'Personal'), client: 'codex' }] })
  render(<CompareDialog projectId="p1" accountId="a1" onClose={close} />)
  expect(screen.getByRole('combobox', { name: 'Agent 1' })).toHaveTextContent('Claude · Work')
  expect(screen.getByRole('combobox', { name: 'Agent 2' })).toHaveTextContent('Codex · Personal')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Add rate limiting' } })
  fireEvent.click(screen.getByRole('button', { name: en.compare.start }))
  await vi.waitFor(() => expect(close).toHaveBeenCalled())
  expect(log).toEqual([
    [
      'start',
      'p1',
      [
        { accountId: 'a1', model: null },
        { accountId: 'a2', model: null }
      ],
      'Add rate limiting'
    ]
  ])
})

test('the bar on top names the question, stops both and ends the comparison', () => {
  const running = {
    id: 'c1',
    projectId: 'p1',
    title: 'Faster search',
    status: 'running'
  } as Session
  useApp.setState({ sessions: { p1: [running] } })
  render(<CompareHead />)
  expect(screen.getByRole('heading', { name: 'Faster search' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: en.compare.stopAll }))
  fireEvent.click(screen.getByRole('button', { name: en.compare.close }))
  expect(log).toEqual([['stop'], ['close']])
})

test('under the panes: what each did, keep one, and a box for both', () => {
  const chat = (id: string, accountId: string, status: string) =>
    ({ id, accountId, projectId: 'p1', status }) as Session
  const done = [
    { type: 'user_message', text: 'go', attachments: [] },
    { type: 'diff', path: 'src/a.ts', unified: '@@ -1 +1 @@\n-a\n+b\n' },
    {
      type: 'turn_end',
      cost_usd: null,
      is_error: false,
      duration_ms: 100_000,
      context_tokens: null,
      context_window: null
    }
  ] as unknown as AgentEvent[]
  useApp.setState({
    sessions: { p1: [chat('c1', 'a1', 'idle'), chat('c2', 'a2', 'running')] },
    events: { c1: done.map((event, at) => ({ event, at })), c2: [] },
    keepCompared: async (id) => void log.push(['keep', id]),
    openReview: async (target) => void log.push(['review', target])
  })
  render(<CompareBar />)
  const first = within(screen.getByRole('region', { name: 'Claude · Work' }))
  expect(first.getByText('Changed 1 file')).toBeInTheDocument()
  expect(first.getByText('1m 40s')).toBeInTheDocument()
  // The one still at work can't be kept yet.
  const second = within(screen.getByRole('region', { name: 'Claude · Personal' }))
  expect(second.getByRole('button', { name: en.compare.keep })).toBeDisabled()
  fireEvent.click(first.getByRole('button', { name: en.compare.changes }))
  fireEvent.click(first.getByRole('button', { name: en.compare.keep }))
  fireEvent.change(screen.getByRole('textbox', { name: en.compare.write }), {
    target: { value: 'again' }
  })
  fireEvent.click(screen.getByRole('button', { name: en.compare.sendAll }))
  expect(log).toEqual([
    ['review', { sessionId: 'c1' }],
    ['keep', 'c1'],
    ['send', 'again']
  ])
})

test('the menu offers Compare with a usable account, and says so without one', () => {
  const opened = vi.fn()
  const open = () => {
    const view = render(
      <ContextMenu>
        <ContextMenuTrigger>chat</ContextMenuTrigger>
        <ContextMenuContent>
          <CompareItem onOpen={opened} />
        </ContextMenuContent>
      </ContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('chat'))
    return view
  }
  const view = open()
  fireEvent.click(screen.getByRole('menuitem', { name: en.chatMenu.compare }))
  expect(opened).toHaveBeenCalledTimes(1)
  view.unmount()
  // Those known to be signed out don't count.
  useApp.setState({
    status: { a1: { signedIn: false, method: null }, a2: { signedIn: false, method: null } }
  })
  open()
  expect(screen.getByRole('menuitem', { name: en.compare.needOne })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
})

test('up to six agents, also one account with several models, but no two the same', async () => {
  useApp.setState({ accounts: [acc('a1', 'Work')] })
  render(<CompareDialog projectId="p1" accountId="a1" onClose={() => {}} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'go' } })
  const models = () =>
    screen.getAllByRole('combobox', { name: /^Model of/ }).map((x) => x.textContent)
  // One account: the second agent takes another model.
  expect(new Set(models()).size).toBe(2)
  expect(screen.getByRole('button', { name: 'Remove agent 1' })).toBeDisabled()
  const add = () => screen.queryByRole('button', { name: en.compare.add })
  while (add()) {
    fireEvent.click(add()!)
  }
  expect(models()).toHaveLength(6)
  expect(screen.getByText(/^6 agents use about 6 times/)).toBeInTheDocument()
  while (screen.queryByText(en.compare.same) === null && models().length > 2) {
    fireEvent.click(screen.getByRole('button', { name: 'Remove agent 1' }))
  }
  fireEvent.click(screen.getByRole('button', { name: en.compare.start }))
  await vi.waitFor(() => expect(log).toHaveLength(1))
})

test('a project without Git takes two at most', () => {
  useApp.setState({ git: { 'p:p1': null } as never })
  render(<CompareDialog projectId="p1" accountId="a1" onClose={() => {}} />)
  expect(screen.queryByRole('button', { name: en.compare.add })).toBeNull()
  expect(screen.getByText(new RegExp(en.compare.noCopies.slice(0, 20)))).toBeInTheDocument()
})

test('without a usable account the dialog says so', () => {
  useApp.setState({ accounts: [] })
  render(<CompareDialog projectId="p1" accountId="a1" onClose={() => {}} />)
  expect(screen.getByText(en.compare.needOne)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.compare.start })).toBeDisabled()
})
