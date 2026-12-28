/** Tests for the sidebar's "Latest first" view: one list of every project's chats, and rows that stay put under the pointer. */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { project, session } from '../../../e2e/fixtures/data'
import type { Session } from '../../lib/api'
import { mockLayout } from '../../test/layout'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
vi.mock('./MessageHits', () => ({ MessageHits: () => null }))

const { useApp, initialState } = await import('../../stores/app')
const { useSidebar } = await import('../../stores/sidebar')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { Sidebar } = await import('./Sidebar')

const site = { ...project, id: 'proj-2', name: 'website' }
/** A chat last active `ago` minutes ago. */
const chat = (title: string, ago: number, extra: Partial<Session> = {}): Session => ({
  ...session,
  id: title,
  title,
  lastActivityAt: Date.now() - ago * 60_000,
  ...extra
})
const setChats = (a: Session[], b: Session[]) =>
  useApp.setState({ sessions: { [project.id]: a, [site.id]: b } })
/** The chats' titles, top to bottom. */
const titles = () => screen.getAllByText(/^chat /).map((x) => x.textContent)

beforeEach(() => {
  mockLayout({ row: 52 })
  useSidebar.getState().show('latest')
  useApp.setState({ ...initialState, ready: 'ok', projects: [project, site] })
  setChats(
    [chat('chat a', 5), chat('chat run', 1, { status: 'running' })],
    [
      chat('chat b', 2, { projectId: site.id }),
      chat('chat away', 0, { projectId: site.id, snoozedUntil: Date.now() + 1e9 })
    ]
  )
  render(
    <TooltipProvider>
      <Sidebar />
    </TooltipProvider>
  )
})

test('chats of every project come by last activity, with Working open and Snoozed closed', () => {
  expect(titles()).toEqual(['chat b', 'chat a', 'chat run'])
  expect(screen.getByText('Working 1')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Snoozed 1'))
  expect(screen.getByText('chat away')).toBeInTheDocument()
  // A search still goes by project.
  fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'chat' } })
  expect(screen.getByText('website')).toBeInTheDocument()
})

test('no row moves while the pointer is over the list', () => {
  const list = screen.getByText('Working 1').closest('div')!
  fireEvent.pointerEnter(list)
  act(() =>
    setChats([chat('chat a', 0), chat('chat run', 1)], [chat('chat b', 2, { projectId: site.id })])
  )
  expect(titles()).toEqual(['chat b', 'chat a', 'chat run'])
  fireEvent.pointerLeave(list)
  expect(titles()).toEqual(['chat a', 'chat run', 'chat b'])
})
