/** Settings → Projects → a project: its worktree hooks (Phase 4 §6.1.1). */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import '../../../i18n'
import en from '../../../i18n/en.json'
import type { HookSettings, HooksView } from '../../../lib/api'
import { useHooks } from '../../../stores/hooks'
import { useSettings } from '../../../stores/settings'
import { ProjectSection } from './Project'

const h = en.hooks.settings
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
const save = vi.fn(async () => {})
const approve = vi.fn(async () => {})
const load = vi.fn(async () => {})

beforeEach(() => {
  save.mockClear()
  approve.mockClear()
  useHooks.setState({ views: { p1: view }, save, approve, load, revoke: vi.fn(async () => {}) })
  useSettings.setState({ projectId: 'p1' })
})

test('the repo setup script needs approval; Approve approves its content', async () => {
  render(<ProjectSection />)
  const setup = screen.getByRole('group', { name: en.hooks.trust.setupScript })
  expect(within(setup).getByText('bun install')).toBeInTheDocument()
  expect(within(setup).getByText('nexum.yaml')).toBeInTheDocument()
  expect(within(setup).getByText(h.needsApproval)).toBeInTheDocument()
  await userEvent.click(within(setup).getByRole('button', { name: h.approve }))
  expect(approve).toHaveBeenCalledWith('p1', 'h1', false)
})

test('a local archive script is shown and saved on this computer', async () => {
  render(<ProjectSection />)
  const archive = screen.getByRole('group', { name: en.hooks.trust.archiveScript })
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
  await userEvent.click(screen.getByRole('button', { name: new RegExp(h.advanced) }))
  await userEvent.click(screen.getByRole('radio', { name: new RegExp(h.sourceBoth) }))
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

test('a project with no repo file says so', () => {
  useHooks.setState({
    views: { p1: { ...view, fileName: null, file: null, setupHash: null, setupTrusted: true } }
  })
  render(<ProjectSection />)
  expect(screen.getByText(h.noFile.replace('{{file}}', 'nexum.yaml'))).toBeInTheDocument()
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
