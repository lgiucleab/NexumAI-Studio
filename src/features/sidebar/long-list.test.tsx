/** Tests for a long session list in the sidebar: only a window of rows is mounted. */
import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { project, session } from '../../../e2e/fixtures/data'
import { mockLayout } from '../../test/layout'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
vi.mock('./MessageHits', () => ({ MessageHits: () => null }))

const { useApp, initialState } = await import('../../stores/app')
const { TooltipProvider } = await import('../../components/ui/tooltip')
const { Sidebar } = await import('./Sidebar')

test('a project with 5,000 recent chats mounts only a window of rows', () => {
  mockLayout({ row: 52 })
  const now = Date.now()
  const many = Array.from({ length: 5000 }, (_, i) => ({
    ...session,
    id: `s${i}`,
    title: `Chat ${i}`,
    createdAt: now,
    lastActivityAt: now
  }))
  useApp.setState({
    ...initialState,
    ready: 'ok',
    projects: [project],
    sessions: { [project.id]: many }
  })
  render(
    <TooltipProvider>
      <Sidebar />
    </TooltipProvider>
  )
  const shown = screen.getAllByText(/^Chat \d+$/).length
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan(100)
})
