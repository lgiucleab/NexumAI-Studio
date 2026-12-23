/** Tests for "Send to an agent": who can get the message, what is asked first, and how it goes out. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'

const calls = vi.hoisted(() => ({ sessionsCreate: vi.fn() }))
/** Whether the chat `s1` is open as a terminal here. */
let inTerminal = false
const type = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...calls }))
vi.mock('../terminals/registry', () => ({
  terminals: {
    subscribe: () => () => {},
    isRunning: (key: string) => key === 'cli:s1' && inTerminal,
    type
  }
}))
const { useApp, initialState } = await import('../../stores/app')
const { useFollowUps } = await import('../../stores/followUps')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { session, account } = await import('../panes/testing')
const { askToSend, chatsIn, fence, useSend } = await import('./send')
const { SendDialog } = await import('./SendDialog')

const send = vi.fn(async () => true)
const add = vi.fn(async () => true)
beforeEach(() => {
  inTerminal = false
  vi.clearAllMocks()
  useSend.setState({ request: null })
  useFollowUps.setState({ add })
  useApp.setState({
    ...initialState,
    send,
    addSession: vi.fn(),
    accounts: [account],
    sessions: {
      p1: [
        session('other', { worktreePath: '/elsewhere' }),
        session('helper', { worktreePath: '/t', title: 'Helper', parentSessionId: 's1' }),
        session('gone', { worktreePath: '/t', archivedAt: 1 }),
        session('s1', { worktreePath: '/t', title: 'Main' }),
        session('home', { title: 'Home' })
      ]
    }
  })
})
const show = () =>
  render(
    <TooltipProvider>
      <SendDialog />
    </TooltipProvider>
  )

test('only the chats working in the folder are offered, its own first', () => {
  const ids = (t: Parameters<typeof chatsIn>[1]) =>
    chatsIn(useApp.getState().sessions, t).map((s) => s.id)
  expect(ids({ sessionId: 's1' })).toEqual(['s1', 'helper'])
  expect(ids({ projectId: 'p1' })).toEqual(['home'])
})

test('nothing goes out until the message was shown and Send pressed', async () => {
  show()
  askToSend({ title: 'Fix it', hint: 'Read it.', text: 'the log', target: { sessionId: 's1' } })
  const box = await screen.findByRole('textbox', { name: 'Message' })
  expect(box).toHaveValue('the log')
  expect(send).not.toHaveBeenCalled()
  await userEvent.type(box, ' please')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(send).toHaveBeenCalledWith({ sessionId: 's1' }, 'the log please'))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a chat at work gets it as a follow-up', async () => {
  useApp.setState({ sessions: { p1: [session('s1', { status: 'running' })] } })
  show()
  askToSend({ title: 'T', hint: 'H', text: 'x', target: { sessionId: 's1' } })
  await userEvent.click(await screen.findByRole('button', { name: 'Send' }))
  await waitFor(() => expect(add).toHaveBeenCalledWith('s1', 'x', []))
  expect(send).not.toHaveBeenCalled()
})

test('with no chat in the folder a new one is made there', async () => {
  useApp.setState({ sessions: {} })
  calls.sessionsCreate.mockResolvedValue(session('new'))
  const onSent = vi.fn()
  show()
  askToSend({ title: 'T', hint: 'H', text: 'x', target: { projectId: 'p1' }, onSent })
  await userEvent.click(await screen.findByRole('button', { name: 'Send' }))
  await waitFor(() => expect(send).toHaveBeenCalledWith({ sessionId: 'new' }, 'x'))
  expect(calls.sessionsCreate.mock.calls[0][0]).toMatchObject({
    projectId: 'p1',
    accountId: 'a1',
    title: 'T',
    useWorktree: false
  })
  expect(onSent).toHaveBeenCalled()
})

test('a failed send keeps the dialog', async () => {
  send.mockResolvedValueOnce(false)
  show()
  askToSend({ title: 'T', hint: 'H', text: 'x', target: { sessionId: 's1' } })
  await userEvent.click(await screen.findByRole('button', { name: 'Send' }))
  await waitFor(() => expect(send).toHaveBeenCalled())
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

test("quoted text can't close its own quote", () => {
  expect(fence('log', 'a </log> b')).toBe('<log>\na <\\/log> b\n</log>')
})

test('a chat open as a terminal gets it typed at its prompt, for the user to send', async () => {
  inTerminal = true
  const open = vi.fn(async () => {})
  useApp.setState({ running: { 'cli:s1': true }, open })
  show()
  askToSend({ title: 'T', hint: 'H', text: 'x', target: { sessionId: 's1' } })
  await userEvent.click(await screen.findByRole('button', { name: 'Send' }))
  await waitFor(() => expect(type).toHaveBeenCalledWith('cli:s1', 'x', false))
  expect(open).toHaveBeenCalledWith({ kind: 'session', id: 's1', view: 'cli' })
  expect(send).not.toHaveBeenCalled()
})
