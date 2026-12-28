/** Tests for the chat right-click menu: its items, its letter keys and the delete question. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('../terminals/registry', () => ({
  terminals: { subscribe: () => () => {}, isRunning: () => false, attach() {}, detach() {} }
}))
const cleanupLosing = vi.hoisted(() => vi.fn(async (): Promise<[string, number | null][]> => []))
vi.mock('../../lib/api', async (original) => ({ ...(await original<object>()), cleanupLosing }))
const { useApp, initialState } = await import('../../stores/app')
const { ChatMenu } = await import('./ChatMenu')
const { useSelection } = await import('./selection')
const { account, project, session } = await import('../panes/testing')
const { default: en } = await import('../../i18n/en.json')

const updateSession = vi.fn(async () => {})
const deleteSessions = vi.fn(async () => {})
const sleep = vi.fn(async () => {})
const writeTitle = vi.fn(async () => {})

beforeEach(() => {
  updateSession.mockClear()
  deleteSessions.mockClear()
  sleep.mockClear()
  cleanupLosing.mockReset().mockResolvedValue([])
  useSelection.setState({ ids: [], folded: [] })
  useApp.setState({
    ...initialState,
    projects: [project],
    accounts: [account],
    sessions: { p1: [session('s1', { worktreePath: '/w' })] },
    updateSession,
    deleteSessions,
    sleep,
    writeTitle
  })
})

/** Renders the menu around a row and opens it with a right-click. */
function openMenu(extra = {}) {
  const s = session('s1', { worktreePath: '/w', ...extra })
  render(
    <ChatMenu session={s}>
      <button type="button">{s.title}</button>
    </ChatMenu>
  )
  fireEvent.contextMenu(screen.getByRole('button', { name: s.title }))
  return screen.getByRole('menu')
}

/** Opens the menu's submenu `name`. */
const sub = (name: string) => fireEvent.click(screen.getByRole('menuitem', { name }))

test('the menu is short: ten items at most, the rest under Organize and More', () => {
  openMenu()
  const top = screen.getAllByRole('menuitem').map((x) => x.textContent)
  expect(top.length).toBeLessThanOrEqual(10)
  for (const name of [
    'rename',
    'pin',
    'markUnread',
    'openTerminal',
    'archive',
    'delete'
  ] as const) {
    expect(screen.getByRole('menuitem', { name: new RegExp(en.chatMenu[name]) })).toBeVisible()
  }
  sub(en.chatMenu.organize)
  for (const name of [en.chatMenu.moveToSection, en.chatMenu.nestUnder]) {
    expect(screen.getByRole('menuitem', { name })).toBeInTheDocument()
  }
  sub(en.chatMenu.more)
  for (const name of [en.chatMenu.openPr, en.chatMenu.fork, en.chatMenu.keepAwake]) {
    expect(screen.getByRole('menuitem', { name })).toBeInTheDocument()
  }
})

test('More has a new title written by the agent', () => {
  openMenu()
  sub(en.chatMenu.more)
  fireEvent.click(screen.getByRole('menuitem', { name: en.chatMenu.writeTitle }))
  expect(writeTitle).toHaveBeenCalledWith('s1')
})

test('P pins the chat and closes the menu', () => {
  const menu = openMenu()
  fireEvent.keyDown(menu, { key: 'p' })
  expect(updateSession).toHaveBeenCalledWith('s1', { pinned: true })
  expect(screen.queryByRole('menu')).toBeNull()
})

test('a pinned chat offers Unpin', () => {
  openMenu({ pinned: true })
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(en.chatMenu.unpin) }))
  expect(updateSession).toHaveBeenCalledWith('s1', { pinned: false })
})

test('⌫ asks before deleting, and can remove the worktree too', async () => {
  const menu = openMenu()
  fireEvent.keyDown(menu, { key: 'Backspace' })
  expect(deleteSessions).not.toHaveBeenCalled()
  fireEvent.click(await screen.findByRole('checkbox', { name: en.chatMenu.removeWorktree }))
  fireEvent.click(screen.getByRole('button', { name: en.common.delete }))
  await waitFor(() => expect(deleteSessions).toHaveBeenCalledWith(['s1'], true))
})

test('separate copies with work that exists nowhere else are named, and asked about again', async () => {
  useApp.setState({
    sessions: { p1: [session('s1', { worktreePath: '/w' }), session('s2', { worktreePath: '/v' })] }
  })
  useSelection.setState({ ids: ['s1', 's2'] })
  cleanupLosing.mockResolvedValue([['s2', 3]])
  openMenu()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Delete 2…' }))
  fireEvent.click(await screen.findByRole('checkbox', { name: en.multi.removeWorktrees }))
  fireEvent.click(screen.getByRole('button', { name: en.common.delete }))
  const alert = await screen.findByRole('alert')
  expect(cleanupLosing).toHaveBeenCalledWith(['s1', 's2'])
  expect(alert).toHaveTextContent('Title s2')
  expect(alert).toHaveTextContent('Changes not committed: 3')
  expect(alert).not.toHaveTextContent('Title s1')
  expect(deleteSessions).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: en.cleanup.loseConfirm }))
  expect(deleteSessions).toHaveBeenCalledWith(['s1', 's2'], true)
})

test('nothing is deleted when the question is closed, or fails, while the copies are looked at', async () => {
  let answer: (found: [string, number | null][]) => void = () => {}
  cleanupLosing.mockReturnValueOnce(new Promise((done) => (answer = done)))
  fireEvent.keyDown(openMenu(), { key: 'Backspace' })
  fireEvent.click(await screen.findByRole('checkbox', { name: en.chatMenu.removeWorktree }))
  fireEvent.click(screen.getByRole('button', { name: en.common.delete }))
  fireEvent.click(screen.getByRole('button', { name: en.common.cancel }))
  await act(async () => answer([]))
  expect(deleteSessions).not.toHaveBeenCalled()

  cleanupLosing.mockRejectedValueOnce({ code: 'ssh.away', message: '' })
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Title s1' }))
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Backspace' })
  fireEvent.click(await screen.findByRole('checkbox', { name: en.chatMenu.removeWorktree }))
  const button = screen.getByRole('button', { name: en.common.delete })
  fireEvent.click(button)
  await waitFor(() => expect(button).toBeEnabled())
  expect(deleteSessions).not.toHaveBeenCalled()
})

test('a chat can be linked to an issue: only an issue address is taken', async () => {
  openMenu()
  sub(en.chatMenu.more)
  fireEvent.click(screen.getByRole('menuitem', { name: en.links.link }))
  const box = await screen.findByRole('textbox', { name: en.links.title })
  fireEvent.change(box, { target: { value: 'https://example.com' } })
  fireEvent.click(screen.getByRole('button', { name: en.common.save }))
  expect(screen.getByRole('alert')).toHaveTextContent(en.links.bad)
  expect(updateSession).not.toHaveBeenCalled()
  const link = 'https://linear.app/acme/issue/ENG-214'
  fireEvent.change(box, { target: { value: link } })
  fireEvent.click(screen.getByRole('button', { name: en.common.save }))
  expect(updateSession).toHaveBeenCalledWith('s1', { link })
})

test('a linked chat offers to open and unlink it', () => {
  openMenu({ link: 'https://github.com/o/r/pull/7' })
  sub(en.chatMenu.more)
  expect(screen.getByRole('menuitem', { name: 'Open #7' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('menuitem', { name: en.links.unlink }))
  expect(updateSession).toHaveBeenCalledWith('s1', { link: null })
})

test('a parent chat sleeps or is deleted alone or with its children', async () => {
  useApp.setState({
    sessions: { p1: [session('s1'), session('s2', { nestParentId: 's1', worktreePath: '/w2' })] }
  })
  const menu = openMenu({ worktreePath: null })
  sub(en.chatMenu.more)
  fireEvent.click(screen.getByRole('menuitem', { name: en.multi.sleep }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'With children (1)' }))
  expect(sleep).toHaveBeenCalledWith(['s1', 's2'])

  fireEvent.contextMenu(screen.getByRole('button', { name: 'Title s1' }))
  fireEvent.keyDown(menu.isConnected ? menu : screen.getByRole('menu'), { key: 'Backspace' })
  expect(screen.queryByRole('checkbox')).toBeNull()
  fireEvent.click(await screen.findByRole('radio', { name: 'With children (1)' }))
  expect(screen.getByRole('checkbox', { name: en.multi.removeWorktrees })).not.toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: en.common.delete }))
  expect(deleteSessions).toHaveBeenCalledWith(['s1', 's2'], false)
})

test('several selected chats share one menu, and an action ends the selection', async () => {
  useApp.setState({ sessions: { p1: [session('s1'), session('s2')] } })
  useSelection.setState({ ids: ['s1', 's2'] })
  openMenu()
  expect(screen.queryByRole('menuitem', { name: new RegExp(en.chatMenu.rename) })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: en.chatMenu.pin }))
  expect(updateSession.mock.calls).toEqual([
    ['s1', { pinned: true }],
    ['s2', { pinned: true }]
  ])
  expect(useSelection.getState().ids).toEqual([])
})

test('Snooze puts the chat away for the time picked; a snoozed one can be woken', () => {
  openMenu()
  sub(en.chatMenu.snooze)
  fireEvent.click(screen.getByRole('menuitem', { name: en.chatMenu.snoozeFor.wake }))
  expect(updateSession).toHaveBeenLastCalledWith('s1', { snoozedUntil: 8.64e15 })
  cleanup()
  openMenu({ snoozedUntil: 8.64e15 })
  fireEvent.click(screen.getByRole('menuitem', { name: en.chatMenu.unsnooze }))
  expect(updateSession).toHaveBeenLastCalledWith('s1', { snoozedUntil: null })
})

test('a chat moves to another project; one with its own copy of the files cannot', () => {
  const moveChat = vi.fn(async () => {})
  const other = { ...project, id: 'p2', name: 'api' }
  useApp.setState({ projects: [project, other], moveChat })
  openMenu()
  sub(en.chatMenu.organize)
  expect(screen.getByRole('menuitem', { name: en.chatMenu.moveToProject })).toHaveAttribute(
    'data-disabled'
  )
  cleanup()
  openMenu({ worktreePath: null })
  sub(en.chatMenu.organize)
  sub(en.chatMenu.moveToProject)
  expect(screen.queryByRole('menuitem', { name: project.name })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: 'api' }))
  expect(moveChat).toHaveBeenCalledWith('s1', 'p2')
})

test('F2 on the row renames the chat', () => {
  render(
    <ChatMenu session={session('s1')}>
      <button type="button">row</button>
    </ChatMenu>
  )
  fireEvent.keyDown(screen.getByRole('button', { name: 'row' }), { key: 'F2' })
  expect(screen.getByRole('dialog', { name: en.chatMenu.renameTitle })).toBeVisible()
})
