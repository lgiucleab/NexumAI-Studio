/** Tests for quick commands: the tab bar's menu, a terminal's submenu and the dialog. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { SavedCommand } from '../../lib/api'

const typed = vi.fn()
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, type: typed, focus: vi.fn(), isRunning: () => false }
}))

const { useKeys } = await import('../../lib/keyboard/shortcuts')
const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { ContextMenu, ContextMenuContent, ContextMenuTrigger } =
  await import('../../components/ui/context-menu')
const { QuickCommandsMenu } = await import('./QuickCommandsMenu')
const { QuickCommandsSub } = await import('./QuickCommandsSub')
const { runInTerminal } = await import('./dialog')
const { QuickCommandDialog } = await import('./QuickCommandDialog')

/** A quick command of project p1. */
const command = (id: string, p: Partial<SavedCommand> = {}): SavedCommand => ({
  id,
  projectId: 'p1',
  label: '',
  command: 'bun run test',
  agent: null,
  appendEnter: true,
  createdAt: 1,
  ...p
})
const start = command('c1', { label: 'Start the app', command: 'bun run tauri dev' })
const review = command('c2', {
  projectId: null,
  label: 'Review',
  command: 'Review my changes',
  agent: 'codex'
})

const runCommand = vi.fn(async () => {})
const saveCommand = vi.fn(async () => true)
const removeCommand = vi.fn(async () => {})

beforeEach(() => {
  vi.clearAllMocks()
  useApp.setState({
    ...initialState,
    activeProject: 'p1',
    projects: [{ id: 'p1', name: 'demo-app' }] as never,
    accounts: [
      { id: 'a1', client: 'claude' },
      { id: 'a2', client: 'codex' }
    ] as never,
    commands: {
      p1: [start, command('c3')],
      p2: [command('c9', { label: 'Elsewhere' })],
      '': [review]
    },
    runCommand,
    saveCommand,
    removeCommand
  })
})

/** Opens the tab bar's menu, with the dialog mounted beside it as in the app. */
async function openMenu() {
  render(
    <TooltipProvider>
      <QuickCommandsMenu />
      <QuickCommandDialog />
    </TooltipProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: en.quick.title }))
}

test("the menu lists this project's commands, then every project's, and runs one", async () => {
  await openMenu()
  expect(screen.getAllByRole('option').map((o) => o.dataset.command)).toEqual(['c1', 'c3', 'c2'])
  expect(screen.getByText('demo-app')).toBeInTheDocument()
  // Named after its command when it has no name.
  expect(screen.getAllByText('bun run test').length).toBeGreaterThan(0)
  expect(screen.getByText(`${en.clients.codex}: Review my changes`)).toBeInTheDocument()
  await userEvent.type(screen.getByRole('combobox'), 'tauri')
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await userEvent.keyboard('{Enter}')
  expect(runCommand).toHaveBeenCalledWith('c1')
  expect(screen.queryByRole('option')).toBeNull()
})

test('a row edits and deletes without running', async () => {
  await openMenu()
  const row = screen.getAllByRole('option')[0]
  await userEvent.click(within(row).getByRole('button', { name: en.quick.remove }))
  expect(removeCommand).toHaveBeenCalledWith('c1')
  await userEvent.click(within(row).getByRole('button', { name: en.quick.edit }))
  expect(runCommand).not.toHaveBeenCalled()
  const name = await screen.findByLabelText(en.quick.name)
  expect(name).toHaveValue('Start the app')
  fireEvent.change(name, { target: { value: 'Start' } })
  await userEvent.click(screen.getByRole('switch', { name: en.quick.enter }))
  await userEvent.click(screen.getByRole('button', { name: en.quick.save }))
  expect(saveCommand).toHaveBeenCalledWith(
    {
      projectId: 'p1',
      label: 'Start',
      command: 'bun run tauri dev',
      agent: null,
      appendEnter: false
    },
    'c1'
  )
  await waitFor(() => expect(screen.queryByLabelText(en.quick.name)).toBeNull())
})

test('a new agent prompt for every project', async () => {
  await openMenu()
  await userEvent.click(screen.getByText(en.quick.add))
  const save = await screen.findByRole('button', { name: en.quick.save })
  expect(save).toBeDisabled()
  await userEvent.click(screen.getByRole('radio', { name: en.quick.agentPrompt }))
  fireEvent.change(screen.getByLabelText(en.quick.prompt), { target: { value: ' Review it ' } })
  await userEvent.click(screen.getByRole('radio', { name: en.quick.allProjects }))
  await userEvent.click(save)
  expect(saveCommand).toHaveBeenCalledWith(
    { projectId: null, label: '', command: 'Review it', agent: 'claude', appendEnter: true },
    undefined
  )
})

// Opened once: Radix opens a context submenu only once per fake page (the e2e opens it again).
test("in a terminal's menu a command is typed there and a prompt opens its chat", async () => {
  render(
    <ContextMenu>
      <ContextMenuTrigger>here</ContextMenuTrigger>
      <ContextMenuContent>
        <QuickCommandsSub termKey="terminal:t1" />
      </ContextMenuContent>
    </ContextMenu>
  )
  fireEvent.contextMenu(screen.getByText('here'))
  fireEvent.click(await screen.findByRole('menuitem', { name: en.quick.title }))
  const start = await screen.findByRole('menuitem', { name: 'Start the app' })
  expect(screen.getByRole('menuitem', { name: 'Review' })).toBeInTheDocument()
  fireEvent.click(start)
  expect(typed).toHaveBeenCalledWith('terminal:t1', 'bun run tauri dev', true)
  expect(runCommand).not.toHaveBeenCalled()
  runInTerminal('terminal:t1', review)
  expect(runCommand).toHaveBeenCalledWith('c2')
  expect(typed).toHaveBeenCalledTimes(1)
})

test("a command's key runs it once, and never one of another project", async () => {
  useKeys.setState({ changed: { 'quick:c1': 'CmdOrCtrl+Alt+T', 'quick:c9': 'CmdOrCtrl+Alt+U' } })
  render(<QuickCommandDialog />)
  const held = { ctrlKey: true, altKey: true }
  fireEvent.keyDown(window, { key: 't', code: 'KeyT', ...held })
  fireEvent.keyDown(window, { key: 't', code: 'KeyT', repeat: true, ...held })
  fireEvent.keyDown(window, { key: 'u', code: 'KeyU', ...held })
  expect(runCommand.mock.calls).toEqual([['c1']])
  useKeys.setState({ changed: {} })
})
