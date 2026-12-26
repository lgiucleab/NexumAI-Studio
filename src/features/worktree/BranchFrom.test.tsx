/** Tests for the draft's "from main" button: picking a start, the default, names and emoji. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { Branch, GitStatus, HooksView } from '../../lib/api'

const branches: Branch[] = [
  { full: 'refs/heads/main', name: 'main', remote: false },
  { full: 'refs/heads/nexum/login', name: 'nexum/login', remote: false },
  { full: 'refs/remotes/origin/auth', name: 'origin/auth', remote: true }
]
vi.mock('../../lib/api', async (original) => ({
  ...(await original<object>()),
  gitBranches: async () => branches
}))
vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false }
}))
const { useApp, initialState } = await import('../../stores/app')
const { useHooks } = await import('../../stores/hooks')
const { session } = await import('../panes/testing')
const { BranchFrom } = await import('./BranchFrom')

const b = en.branchFrom
const choice = () => useApp.getState().draft.worktree
const save = vi.fn(async () => {})
const settings = { baseRef: null } as HooksView['settings']

/** Opens the popover for a message being typed. */
async function open(message = 'Fix the PATH bug\nplease') {
  render(<BranchFrom projectId="p1" message={message} />)
  await userEvent.click(screen.getByRole('button', { name: /^from/ }))
}

beforeEach(() => {
  save.mockClear()
  useHooks.setState({ views: { p1: { settings } as HooksView }, load: async () => {}, save })
  useApp.setState({
    ...initialState,
    git: { 'p:p1': { branch: 'main' } as GitStatus },
    sessions: { p1: [session('s1', { title: 'Login work', branch: 'nexum/login' })] }
  })
})

test('picking a branch makes it the start, and the default undoes it', async () => {
  await open()
  await userEvent.click(await screen.findByRole('option', { name: /nexum\/login.*Login work/ }))
  expect(choice()).toMatchObject({ projectId: 'p1', base: 'refs/heads/nexum/login' })
  await userEvent.click(screen.getByRole('button', { name: 'from nexum/login' }))
  await userEvent.click(await screen.findByRole('option', { name: /^main/ }))
  expect(choice()?.base).toBeNull()
  expect(screen.getByRole('button', { name: 'from main' })).toBeInTheDocument()
})

test('search narrows the list and offers a pasted commit', async () => {
  await open()
  const box = screen.getByPlaceholderText(b.search)
  await userEvent.type(box, 'auth')
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
  await userEvent.clear(box)
  await userEvent.type(box, 'zzz')
  expect(await screen.findByText(b.none)).toBeInTheDocument()
  await userEvent.clear(box)
  await userEvent.type(box, '1a2b3c4d5e')
  await userEvent.click(await screen.findByRole('option', { name: 'Commit 1a2b3c4d5e' }))
  expect(choice()?.base).toBe('1a2b3c4d5e')
  expect(screen.getByRole('button', { name: 'from 1a2b3c4' })).toBeInTheDocument()
})

test('right-click makes a branch the project’s default', async () => {
  await open()
  fireEvent.contextMenu(await screen.findByRole('option', { name: /origin\/auth/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: b.setDefault }))
  expect(save).toHaveBeenCalledWith('p1', { ...settings, baseRef: 'refs/remotes/origin/auth' })
})

test('the names start as what the message gives, and typed ones are kept', async () => {
  await open()
  const name = screen.getByRole('textbox', { name: b.name })
  const branch = screen.getByRole('textbox', { name: b.branchName })
  expect(name).toHaveAttribute('placeholder', 'Fix the PATH bug')
  expect(branch).toHaveAttribute('placeholder', 'nexum/fix-the-path-bug')
  await userEvent.type(name, 'Path fix')
  expect(branch).toHaveAttribute('placeholder', 'nexum/path-fix')
  await userEvent.type(branch, 'lucas/path')
  expect(choice()).toEqual({ projectId: 'p1', name: 'Path fix', branch: 'lucas/path', base: null })
})

test('a shortcode offers emoji: Enter takes one, a closed one completes itself', async () => {
  await open()
  const name = screen.getByRole('textbox', { name: b.name })
  await userEvent.type(name, ':rocke')
  expect(await screen.findByRole('option', { name: /:rocket:/ })).toBeInTheDocument()
  await userEvent.keyboard('{Enter}')
  expect(name).toHaveValue('🚀')
  await userEvent.type(name, ' :tada:')
  expect(name).toHaveValue('🚀 🎉')
  expect(screen.getByRole('textbox', { name: b.branchName })).toHaveAttribute(
    'placeholder',
    'nexum/rocket-party'
  )
})

test('a choice made in another project does not show here', async () => {
  useApp.setState((s) => ({
    draft: {
      ...s.draft,
      worktree: { projectId: 'p2', name: 'x', branch: 'y', base: 'refs/heads/z' }
    }
  }))
  await open()
  expect(screen.getByRole('button', { name: 'from main' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: b.name })).toHaveValue('')
})
