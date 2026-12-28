/**
 * Tests for the layout shell's frame and status bar (spec step 4.1): the
 * workspace sits in a card on the frame, and the 24 px status bar shows the
 * usage roster, sync state and the item menu (Phase 3 item 3).
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Account, GitStatus, Session, UsageSnapshot } from '../../lib/api'
import { layoutOf } from '../../stores/layout'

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
const { clock } = await import('../chat/format')
const { loadAwake, useAwake } = await import('../statusbar/awake')
const { loadBar, setBar, toggleItem, useBar } = await import('../statusbar/prefs')

const session = { id: 's1', projectId: 'p1', accountId: 'a1', branch: null } as Session
const account = { id: 'a1', name: 'Work', client: 'claude' } as Account
const git = { branch: 'fix/sidebar-drag', files: [] } as unknown as GitStatus

/** A reading with `pct` used in the five-hour window. */
const reading = (pct: number, resets: string | null = null) =>
  ({
    ts: 0,
    status: null,
    costUsd: null,
    usage: {
      five_hour_pct: pct,
      five_hour_resets_at: resets,
      seven_day_pct: null,
      seven_day_resets_at: null
    }
  }) as UsageSnapshot

beforeEach(() => {
  localStorage.clear()
  useBar.setState(loadBar())
  useAwake.setState(loadAwake())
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
      p1: layoutOf({ kind: 'session', id: 's1', view: 'chat' })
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

test('the bar shows one usage chip per CLI, worst first, and no branch, account or version', async () => {
  focus()
  useApp.setState({
    accounts: [account, { id: 'x1', name: 'Personal', client: 'codex' } as Account],
    usage: { a1: reading(42), x1: reading(86) }
  })
  render(<StatusBar />)
  const chips = screen.getAllByTitle(/% used$/)
  expect(chips.map((c) => c.title)).toEqual(['Codex 86% used', 'Claude 42% used'])
  expect(chips.map((c) => c.textContent)).toEqual(['Codex 86%', 'Claude 42%'])
  expect(screen.queryByText('fix/sidebar-drag')).toBeNull()
  expect(screen.queryByText('Work')).toBeNull()
  await Promise.resolve()
  expect(screen.queryByText('v9.8.7')).toBeNull()
})

test('the bar speaks in words: the fullest limit says until when, and what says nothing is left out', () => {
  focus()
  const at = new Date(Date.now() + 3_600_000)
  useApp.setState({
    accounts: [account, { id: 'x1', name: 'Personal', client: 'codex' } as Account],
    usage: { a1: reading(60, at.toISOString()) }
  })
  useAwake.setState({ mode: 'off' })
  const { container } = render(<StatusBar />)
  const time = clock(at.getTime(), 'en')
  expect(screen.getByRole('button', { name: en.statusBar.usage })).toHaveTextContent(
    `Claude limit 60% until ${time}`
  )
  // No reading, no server, awake off, resources unasked: nothing about them.
  expect(container).not.toHaveTextContent(/Codex|···| GB/)
  expect(screen.queryByRole('button', { name: /^Ports|^Resources|Keep computer awake/ })).toBeNull()
})

test('sync shows only when signed in and its item is on', () => {
  const { rerender } = render(<StatusBar />)
  expect(screen.queryByText(en.statusBar.synced)).toBeNull()
  useSync.setState({
    status: { configured: true, signedIn: true } as NonNullable<(typeof initialSync)['status']>
  })
  rerender(<StatusBar />)
  expect(screen.getByText(en.statusBar.synced)).toBeInTheDocument()
  act(() => toggleItem('sync'))
  expect(screen.queryByText(en.statusBar.synced)).toBeNull()
})

test('the whole bar can be hidden', () => {
  setBar({ visible: false })
  render(<StatusBar />)
  expect(screen.queryByRole('contentinfo')).toBeNull()
})

test('right-clicking the bar opens a checkbox per item; unchecking hides that chip', async () => {
  focus()
  useApp.setState({ usage: { a1: reading(42) } })
  render(<StatusBar />)
  fireEvent.contextMenu(screen.getByRole('contentinfo'))
  const item = await screen.findByRole('menuitemcheckbox', {
    name: en.statusBar.item.usage.replace('{{name}}', 'Claude')
  })
  expect(item).toHaveAttribute('aria-checked', 'true')
  fireEvent.click(item)
  expect(screen.queryByTitle('Claude 42% used')).toBeNull()
})
