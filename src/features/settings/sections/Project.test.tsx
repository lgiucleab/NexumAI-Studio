/** Settings → Projects → a project: its worktree hooks (Phase 4 §6.1.1). */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import * as api from '../../../lib/api'
import type { HookSettings, HooksView } from '../../../lib/api'
import { savedProjectPrefs } from '../../../lib/project-prefs'
import { initialState, useApp } from '../../../stores/app'
import { account, session } from '../../panes/testing'
import { useQuickDialog } from '../../quick/dialog'
import { useHooks } from '../../../stores/hooks'
import { useSettings } from '../../../stores/settings'
import { ProjectSection } from './Project'

const h = en.hooks.settings
const p = en.settings.project
const settings: HookSettings = {
  setupPolicy: 'run',
  waitForSetup: null,
  source: null,
  localSetup: null,
  localArchive: 'docker compose down',
  alwaysTrust: false,
  approved: [],
  sharedPaths: ['node_modules'],
  baseRef: null,
  repos: [],
  format: { on: false, command: '', files: '' },
  cleanup: 'follow',
  cleanupRules: {
    merged: false,
    unchanged: false,
    unchangedDays: 1,
    inactive: false,
    inactiveDays: 30,
    keepIgnored: false
  }
}
const view: HooksView = {
  settings,
  fileName: 'nexum.yaml',
  file: { setup: 'bun install', archive: null, waitForSetup: true },
  fileError: null,
  setupTrusted: false,
  archiveTrusted: true,
  setupHash: 'h1',
  archiveHash: null,
  entries: [
    { name: 'node_modules', isFolder: true },
    { name: '.env', isFolder: false }
  ]
}
const project = { id: 'p1', name: 'Shop', path: '/code/shop', createdAt: 1 }
const save = vi.fn(async () => {})
const approve = vi.fn(async () => {})
const load = vi.fn(async () => {})

beforeEach(() => {
  save.mockClear()
  localStorage.clear()
  approve.mockClear()
  useHooks.setState({ views: { p1: view }, save, approve, load, revoke: vi.fn(async () => {}) })
  useSettings.setState({ projectId: 'p1' })
})

test('the repo setup script needs approval; Approve approves its content', async () => {
  render(<ProjectSection />)
  const setup = screen.getByRole('group', { name: p.setup })
  expect(within(setup).getByText('bun install')).toBeInTheDocument()
  expect(within(setup).getByText('nexum.yaml')).toBeInTheDocument()
  expect(within(setup).getByText(h.needsApproval)).toBeInTheDocument()
  await userEvent.click(within(setup).getByRole('button', { name: h.approve }))
  expect(approve).toHaveBeenCalledWith('p1', 'h1', false)
})

test('a local archive script is shown and saved on this computer', async () => {
  render(<ProjectSection />)
  const archive = screen.getByRole('group', { name: p.archive })
  const box = within(archive).getByRole('textbox')
  expect(box).toHaveValue('docker compose down')
  fireEvent.change(box, { target: { value: 'make clean' } })
  await userEvent.click(within(archive).getByRole('button', { name: h.save }))
  expect(save).toHaveBeenCalledWith('p1', { ...settings, localArchive: 'make clean' })
})

test('when to run, wait and command source are saved', async () => {
  render(<ProjectSection />)
  await userEvent.click(screen.getByRole('radio', { name: h.policyAsk }))
  expect(save).toHaveBeenLastCalledWith('p1', { ...settings, setupPolicy: 'ask' })
  // The file asks to wait, and no local value overrides it.
  const wait = screen.getByRole('switch', { name: h.wait })
  expect(wait).toBeChecked()
  await userEvent.click(wait)
  expect(save).toHaveBeenLastCalledWith('p1', { ...settings, waitForSetup: false })
  await userEvent.click(screen.getByRole('radio', { name: new RegExp(`^${h.sourceBoth}\\.`) }))
  expect(save).toHaveBeenLastCalledWith('p1', { ...settings, source: 'both' })
})

test('a shared path is picked from the project or typed, and removed', async () => {
  render(<ProjectSection />)
  await userEvent.click(screen.getByRole('button', { name: h.shared.add }))
  expect(screen.getByRole('option', { name: /node_modules/ })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await userEvent.click(screen.getByRole('option', { name: '.env' }))
  expect(save).toHaveBeenLastCalledWith('p1', {
    ...settings,
    sharedPaths: ['node_modules', '.env']
  })
  await userEvent.click(screen.getByRole('button', { name: h.shared.add }))
  await userEvent.type(screen.getByRole('combobox'), 'packages/ui/dist{Enter}')
  expect(save).toHaveBeenLastCalledWith('p1', {
    ...settings,
    sharedPaths: ['node_modules', 'packages/ui/dist']
  })
  await userEvent.click(
    screen.getByRole('button', { name: h.shared.remove.replace('{{path}}', 'node_modules') })
  )
  expect(save).toHaveBeenLastCalledWith('p1', { ...settings, sharedPaths: [] })
})

test('a project with no shared paths says so', () => {
  useHooks.setState({ views: { p1: { ...view, settings: { ...settings, sharedPaths: [] } } } })
  render(<ProjectSection />)
  expect(screen.getByText(h.shared.empty)).toBeInTheDocument()
})

test('without a repo file, the settings can be shared with the team', async () => {
  const share = vi.spyOn(api, 'hooksShare').mockResolvedValue(['nexum.yaml'])
  const plain = { ...view, fileName: null, file: null, setupHash: null, setupTrusted: true }
  useHooks.setState({ views: { p1: plain } })
  const { unmount } = render(<ProjectSection />)
  // Which commands run is asked only when a file has some too.
  expect(screen.queryByText(h.source)).toBeNull()
  load.mockClear()
  await userEvent.click(screen.getByRole('button', { name: p.share, hidden: true }))
  expect(share).toHaveBeenCalledWith('p1')
  await vi.waitFor(() => expect(load).toHaveBeenCalledWith('p1'))
  unmount()
  const none = { ...settings, localArchive: null, sharedPaths: [] }
  useHooks.setState({ views: { p1: { ...plain, settings: none } } })
  render(<ProjectSection />)
  expect(screen.getByRole('button', { name: p.share, hidden: true })).toBeDisabled()
  share.mockRestore()
})

test('the project is renamed when its field is left; a blank name goes back', async () => {
  const renameProject = vi.fn(async () => {})
  useApp.setState({ ...initialState, projects: [project], renameProject })
  render(<ProjectSection />)
  const name = screen.getByRole('textbox', { name: p.name })
  await userEvent.clear(name)
  await userEvent.tab()
  expect(name).toHaveValue('Shop')
  expect(renameProject).not.toHaveBeenCalled()
  await userEvent.clear(name)
  await userEvent.type(name, ' My shop {Enter}')
  expect(renameProject).toHaveBeenCalledWith('p1', 'My shop')
})

test('the usual account and where new chats work are chosen, and ▶ gets a command', async () => {
  useApp.setState({ ...initialState, projects: [project], accounts: [account], projectPrefs: {} })
  render(<ProjectSection />)
  await userEvent.click(screen.getByRole('combobox', { name: p.account }))
  await userEvent.click(screen.getByRole('option', { name: new RegExp(`^${account.name} `) }))
  await userEvent.click(screen.getByRole('combobox', { name: p.chats }))
  await userEvent.click(screen.getByRole('option', { name: p.chatsCopy }))
  const chosen = { p1: { account: account.id, chats: 'copy' } }
  expect(useApp.getState().projectPrefs).toEqual(chosen)
  expect(savedProjectPrefs()).toEqual(chosen)
  const run = screen.getByText(p.runHint).closest<HTMLElement>('[data-setting]')!
  await userEvent.click(within(run).getByRole('button', { name: p.addCommand }))
  expect(useQuickDialog.getState()).toEqual({ open: true, command: null, projectId: 'p1' })
  useQuickDialog.setState({ open: false })
})

test('the project is removed after a question, and not while a chat of it runs', async () => {
  const removeProject = vi.fn(async () => {})
  const busy = session('s1', { status: 'running' })
  useApp.setState({ ...initialState, projects: [project], sessions: { p1: [busy] }, removeProject })
  render(<ProjectSection />)
  const button = screen.getByRole('button', { name: p.remove })
  expect(button).toBeDisabled()
  act(() => useApp.setState({ sessions: { p1: [] } }))
  await userEvent.click(button)
  const ask = within(screen.getByRole('alertdialog'))
  await userEvent.click(ask.getByRole('button', { name: en.common.remove }))
  expect(removeProject).toHaveBeenCalledWith('p1')
  await vi.waitFor(() => expect(useSettings.getState().section).toBe('general'))
})

test('format on save: a switch, then a command saved when its field is left', () => {
  render(<ProjectSection />)
  expect(screen.queryByLabelText(en.formatOnSave.command)).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: en.formatOnSave.title }))
  const on = { on: true, command: '', files: '' }
  expect(save).toHaveBeenLastCalledWith('p1', { ...settings, format: on })
  act(() =>
    useHooks.setState({ views: { p1: { ...view, settings: { ...settings, format: on } } } })
  )
  const field = screen.getByLabelText(en.formatOnSave.command)
  fireEvent.change(field, { target: { value: 'fmt ${file}' } })
  expect(save).toHaveBeenCalledTimes(1)
  fireEvent.blur(field)
  expect(save).toHaveBeenLastCalledWith('p1', {
    ...settings,
    format: { ...on, command: 'fmt ${file}' }
  })
})
