/**
 * Tests for the layout shell's frame and status bar (spec step 4.1): the
 * workspace sits in a card on the frame, and the 24 px status bar shows the
 * focused chat's branch and account, sync state and the app version.
 */
import { render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, GitStatus, Session } from '../../lib/api'

vi.mock('../sidebar/Sidebar', () => ({ Sidebar: () => <div data-testid="sidebar-stub" /> }))
vi.mock('../changes/RightPanel', () => ({
  RightPanel: () => <div data-testid="right-panel-stub" />,
  PanelToggle: () => null
}))
vi.mock('../changes/useGitRefresh', () => ({ useGitRefresh: () => {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '9.8.7' }))

const { default: en } = await import('../../i18n/en.json')
const { useApp, initialState } = await import('../../stores/app')
const { useSync, initialSync } = await import('../../stores/sync')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { Shell } = await import('./Shell')
const { StatusBar } = await import('./StatusBar')

const session = { id: 's1', projectId: 'p1', accountId: 'a1', branch: null } as Session
const account = { id: 'a1', name: 'Work', client: 'claude' } as Account
const git = { branch: 'fix/sidebar-drag', files: [] } as unknown as GitStatus

beforeEach(() => {
  useApp.setState({ ...initialState, ready: 'ok' })
  useSync.setState(initialSync)
})

/** Focuses session s1 of project p1, on the given branch. */
const focus = () =>
  useApp.setState({
    activeProject: 'p1',
    sessions: { p1: [session] },
    accounts: [account],
    git: { 's:s1': git },
    layouts: {
      p1: { kind: 'single', focus: 0, panes: [{ kind: 'session', id: 's1', view: 'chat' }] }
    }
  })

test('the workspace sits in a card on the shell frame, with the status bar below', () => {
  render(
    <TooltipProvider>
      <Shell main={<p>work</p>} />
    </TooltipProvider>
  )
  const frame = document.querySelector('[data-shell-card]')
  const card = document.querySelector('[data-workspace-shell-content]')
  expect(frame).toHaveClass('bg-shell-frame')
  expect(card).toContainElement(screen.getByText('work'))
  expect(frame).toContainElement(screen.getByRole('contentinfo', { name: en.statusBar.label }))
})

test('the status bar shows the focused chat’s branch and account', () => {
  focus()
  render(<StatusBar />)
  expect(screen.getByText('fix/sidebar-drag')).toBeInTheDocument()
  expect(screen.getByText('Work')).toBeInTheDocument()
})

test('the status bar shows the app version, and sync only when signed in', async () => {
  const { rerender } = render(<StatusBar />)
  expect(await screen.findByText('v9.8.7')).toBeInTheDocument()
  expect(screen.queryByText(en.statusBar.synced)).toBeNull()
  useSync.setState({
    status: { configured: true, signedIn: true } as NonNullable<(typeof initialSync)['status']>
  })
  rerender(<StatusBar />)
  expect(screen.getByText(en.statusBar.synced)).toBeInTheDocument()
})
