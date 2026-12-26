/** Tests for "Rewind to here": which message it names, the files' opt-in, the composer and Undo. */
import { act, fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { AgentEvent } from '../../lib/api'
import { Toaster } from '../../components/ui/sonner'

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const api = await import('../../lib/api')
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ChatView } = await import('./ChatView')
const { account, project, session } = await import('../panes/testing')

const user = (text: string): AgentEvent => ({ type: 'user_message', text, attachments: [] })
const check = vi.spyOn(api, 'rewindCheck')
const run = vi.spyOn(api, 'rewindRun')
const undo = vi.spyOn(api, 'rewindUndo')
const stored = vi.spyOn(api, 'sessionsMessages')

/** Renders the chat and opens the question on its second message. */
async function ask() {
  rtlRender(
    <TooltipProvider>
      <ChatView content={{ kind: 'session', id: 's1', view: 'chat' }} compact={false} />
      <Toaster />
    </TooltipProvider>
  )
  await act(async () =>
    fireEvent.click(screen.getAllByRole('button', { name: en.rewind.action })[1])
  )
}

beforeEach(() => {
  check.mockReset().mockResolvedValue({ files: 4, kept: null })
  run.mockReset().mockResolvedValue([])
  undo.mockReset().mockResolvedValue()
  stored.mockReset().mockResolvedValue([])
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    projects: [project],
    accounts: [account],
    status: { a1: { signedIn: true, method: null } },
    sessions: { p1: [session('s1')] },
    events: {
      s1: [
        { event: user('one'), at: 1 },
        { event: { type: 'text_delta', text: 'done' }, at: 2 },
        { event: user('two'), at: 3 }
      ]
    },
    refreshGit: vi.fn(async () => {})
  })
})

test('the files stay unless ticked, and the message goes back to the composer', async () => {
  await ask()
  expect(check).toHaveBeenCalledWith('s1', 1, 'two')
  const box = screen.getByRole('checkbox', { name: en.rewind.files })
  expect(box).not.toBeChecked()
  expect(screen.getByText(/changed since then: 4/)).toBeInTheDocument()
  await act(async () => fireEvent.click(screen.getByRole('button', { name: en.rewind.run })))
  expect(run).toHaveBeenCalledWith('s1', 1, 'two', false)
  expect(screen.getByRole('textbox')).toHaveValue('two')

  // Undo brings the chat back and empties the composer again.
  await act(async () =>
    fireEvent.click(await screen.findByRole('button', { name: en.rewind.undo }))
  )
  expect(undo).toHaveBeenCalledWith('s1')
  await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''))
  expect(stored).toHaveBeenCalledTimes(2)
})

test('ticked, the files go back too', async () => {
  await ask()
  expect(screen.queryByText(en.rewind.own)).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: en.rewind.files }))
  // What would be lost is said, and the button is red.
  expect(screen.getByText(en.rewind.own)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.rewind.runFiles })).toHaveAttribute(
    'data-variant',
    'destructive'
  )
  await act(async () => fireEvent.click(screen.getByRole('button', { name: en.rewind.runFiles })))
  expect(run).toHaveBeenCalledWith('s1', 1, 'two', true)
})

test('files that cannot go back say why', async () => {
  check.mockResolvedValue({ files: null, kept: 'busy' })
  await ask()
  expect(screen.getByRole('checkbox', { name: en.rewind.files })).toBeDisabled()
  expect(screen.getByText(en.rewind.kept.busy)).toBeInTheDocument()
})

test('a working chat offers no rewind', () => {
  useApp.setState({ sessions: { p1: [{ ...session('s1'), status: 'running' }] } })
  rtlRender(
    <TooltipProvider>
      <ChatView content={{ kind: 'session', id: 's1', view: 'chat' }} compact={false} />
    </TooltipProvider>
  )
  expect(screen.queryByRole('button', { name: en.rewind.action })).toBeNull()
  expect(screen.getAllByRole('button', { name: en.rewind.copy })).toHaveLength(2)
})
