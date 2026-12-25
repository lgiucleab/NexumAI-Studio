/** Tests for Compare: the start dialog and the bar that sends to both chats. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../i18n'
import en from '../../i18n/en.json'
import type { Account, Session } from '../../lib/api'
import { useApp } from '../../stores/app'
import { CompareBar } from './CompareBar'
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
    sendBoth: async (text: string) => {
      log.push(['send', text])
    },
    stopBoth: async () => {
      log.push(['stop'])
    },
    closeCompare: () => log.push(['close'])
  })
})

test('the dialog starts a compare on two accounts with the prompt', async () => {
  const close = vi.fn()
  render(<CompareDialog projectId="p1" accountId="a1" onClose={close} />)
  expect(screen.getByRole('combobox', { name: 'Chat A' })).toHaveTextContent('Work')
  expect(screen.getByRole('combobox', { name: 'Chat B' })).toHaveTextContent('Personal')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Add rate limiting' } })
  fireEvent.click(screen.getByRole('button', { name: 'Start' }))
  await vi.waitFor(() => expect(close).toHaveBeenCalled())
  expect(log).toEqual([['start', 'p1', ['a1', 'a2'], 'Add rate limiting']])
})

test('the bar sends to both, stops both and closes', () => {
  const running = { id: 'c1', projectId: 'p1', status: 'running' } as Session
  useApp.setState({ sessions: { p1: [running] } })
  render(<CompareBar />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'again' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send to both' }))
  fireEvent.click(screen.getByRole('button', { name: 'Stop both' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close compare' }))
  expect(log).toEqual([['send', 'again'], ['stop'], ['close']])
})

test('the menu offers Compare with two usable Claude accounts, and says so without them', () => {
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
  // An OpenCode account doesn't count.
  useApp.setState({ accounts: [acc('a1', 'Work'), { ...acc('o1', 'Free'), client: 'open_code' }] })
  open()
  expect(screen.getByRole('menuitem', { name: en.compare.needTwo })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
})

test('with one account the dialog says a second one is needed', () => {
  useApp.setState({ accounts: [acc('a1', 'Work')] })
  render(<CompareDialog projectId="p1" accountId="a1" onClose={() => {}} />)
  expect(screen.getByText('Pick two different accounts')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Start' })).toBeDisabled()
})
