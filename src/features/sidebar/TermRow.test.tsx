/** Tests for the sidebar's command rows. */
import { fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, attach() {}, detach() {}, isRunning: () => false }
}))

const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { CommandRow } = await import('./TermRow')

/** Renders inside the tooltip provider, as the app does. */
const render = (ui: React.ReactElement) => rtlRender(<TooltipProvider>{ui}</TooltipProvider>)
const command = {
  id: 'c1',
  projectId: 'p1',
  label: '',
  agent: null,
  appendEnter: true,
  command: 'bun run tauri dev',
  createdAt: 1
}
/** Calls to the stubbed store actions. */
let calls: unknown[][] = []

beforeEach(() => {
  calls = []
  useApp.setState({
    ...initialState,
    commands: { p1: [command] },
    runCommand: async (id) => void calls.push(['run', id])
  })
})

test('command row shows a green dot while running and a faint one when stopped', () => {
  const { unmount } = render(<CommandRow command={command} shortcut={7} />)
  expect(screen.getByLabelText('Stopped')).toHaveClass('text-faint')
  unmount()
  useApp.setState({ running: { 'command:c1': true } })
  render(<CommandRow command={command} shortcut={7} />)
  expect(screen.getByLabelText('Running')).toHaveClass('text-green')
})

test('clicking a stopped command runs it', () => {
  render(<CommandRow command={command} shortcut={null} />)
  fireEvent.click(screen.getByText('bun run tauri dev'))
  expect(calls).toEqual([['run', 'c1']])
})
