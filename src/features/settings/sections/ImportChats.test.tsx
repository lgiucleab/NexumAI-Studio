/** Tests for "Import chats": nothing is checked at first, and only what is checked comes in. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

vi.mock('../../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const old = (id: string, title: string, projectId: string | null) => ({
  id,
  title,
  projectId,
  accountId: 'a1',
  client: 'claude',
  folder: projectId ? '/web' : '/notes',
  at: 1
})
const importScan = vi.fn(async () => [old('c1', 'Dark theme', 'p1'), old('c2', 'Reading', null)])
const importChat = vi.fn(async () => {})
vi.mock('../../../lib/api', async (original) => ({
  ...(await original<object>()),
  importScan,
  importChat
}))
const { useApp } = await import('../../../stores/app')
const { ImportChats } = await import('./ImportChats')
const { project } = await import('../../panes/testing')
const { default: en } = await import('../../../i18n/en.json')

test('only the checked chats come in, then the projects are read again', async () => {
  const reloadProjects = vi.fn(async () => {})
  useApp.setState({ projects: [project], reloadProjects })
  render(<ImportChats />)
  await userEvent.click(screen.getByRole('button', { name: en.settings.chat.import.open }))
  const box = await screen.findByRole('checkbox', { name: 'Reading' })
  expect(box).not.toBeChecked()
  expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled()
  expect(screen.getByRole('heading', { name: project.name })).toBeInTheDocument()
  expect(
    screen.getByRole('heading', { name: `/notes ${en.settings.chat.import.newProject}` })
  ).toBeInTheDocument()
  await userEvent.click(box)
  await userEvent.click(screen.getByRole('button', { name: 'Import 1' }))
  expect(importChat.mock.calls).toEqual([['a1', 'c2']])
  expect(reloadProjects).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
})
