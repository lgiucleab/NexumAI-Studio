/** Tests for the terminals' settings: picking colors and importing them, history, keeping on. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { TerminalTheme } from '../../../lib/api'

const mocha: TerminalTheme = {
  name: 'Mocha',
  source: 'ghostty',
  colors: { background: '#1e1e2e', foreground: '#cdd6f4' }
}
const find = vi.fn(async (_source: string): Promise<TerminalTheme[]> => [])
const read = vi.fn(async (_name: string, _text: string): Promise<TerminalTheme | null> => null)
const set = vi.fn(async (_on: boolean) => undefined)
vi.mock('../../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  terminalThemesFind: find,
  terminalThemesRead: read,
  backgroundWork: async () => ({
    all: { agents: 3, terminals: 3 },
    background: { agents: 2, terminals: 1 }
  }),
  backgroundSet: set
}))
vi.mock('../../../lib/platform', async (orig) => ({ ...(await orig<object>()), isWindows: false }))

const { default: en } = await import('../../../i18n/en.json')
const { useTerminalColors } = await import('../../../lib/terminal/colors')
const { useQuit } = await import('../../quit/store')
const { ShellHistory } = await import('./Terminal')
const { TerminalColors } = await import('./TerminalColors')
const { KeepRunning } = await import('./KeepRunning')
const text = en.settings.terminal

beforeEach(() => {
  localStorage.clear()
  find.mockReset().mockResolvedValue([])
  read.mockReset().mockResolvedValue(null)
  useTerminalColors.setState({ themes: [], dark: '', light: '' })
})

test('import shows what it found first, and keeps only what is picked', async () => {
  find.mockResolvedValue([mocha, { ...mocha, name: 'Latte' }])
  render(<TerminalColors />)
  expect(find).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: text.importGhostty }))
  expect(find).toHaveBeenCalledWith('ghostty')
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Latte' }))
  expect(useTerminalColors.getState().themes).toEqual([])
  await userEvent.click(screen.getByRole('button', { name: 'Add colors (1)' }))
  expect(useTerminalColors.getState().themes.map((t) => t.name)).toEqual(['Mocha'])
  // Kept, then used only when picked.
  expect(useTerminalColors.getState().dark).toBe('')
  await userEvent.click(await screen.findByRole('radio', { name: /Mocha/ }))
  expect(useTerminalColors.getState()).toMatchObject({ dark: 'ghostty:Mocha', light: '' })
  await userEvent.click(screen.getByRole('button', { name: text.remove }))
  expect(useTerminalColors.getState()).toEqual({ themes: [], dark: '', light: '' })
})

test('light has its own pick, and nothing found says so', async () => {
  useTerminalColors.setState({ themes: [{ ...mocha, id: 'ghostty:Mocha' }] })
  render(<TerminalColors />)
  await userEvent.click(screen.getByRole('radio', { name: text.light }))
  await userEvent.click(screen.getByRole('radio', { name: /Mocha/ }))
  expect(useTerminalColors.getState()).toMatchObject({ dark: '', light: 'ghostty:Mocha' })
  await userEvent.click(screen.getByRole('button', { name: text.importWarp }))
  expect(await screen.findByText(text.noneFound)).toBeInTheDocument()
})

test('a chosen file is read for its colors', async () => {
  read.mockResolvedValue({ ...mocha, source: 'file' })
  const { container } = render(<TerminalColors />)
  const file = new File(['background=#1e1e2e'], 'Mocha')
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } })
  await screen.findByRole('checkbox', { name: 'Mocha' })
  expect(read).toHaveBeenCalledWith('Mocha', 'background=#1e1e2e')
  await userEvent.click(screen.getByRole('button', { name: text.cancel }))
  await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull())
  expect(useTerminalColors.getState().themes).toEqual([])
})

test('history per project is on until switched off, and stays so', async () => {
  const { useOwnHistory } = await import('../../../lib/terminal/history')
  render(<ShellHistory />)
  const toggle = screen.getByRole('switch', { name: text.history })
  expect(toggle).toBeChecked()
  await userEvent.click(toggle)
  expect(useOwnHistory.getState().on).toBe(false)
  vi.resetModules()
  expect((await import('../../../lib/terminal/history')).useOwnHistory.getState().on).toBe(false)
})

test('work after a quit can be switched off, and what runs in the background stopped', async () => {
  render(<KeepRunning />)
  expect(await screen.findByText('2 agents · 1 terminal')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: text.stopAll }))
  expect(useQuit.getState().asked).toEqual({ what: 'stop', count: { agents: 2, terminals: 1 } })
  await userEvent.click(screen.getByRole('switch', { name: text.keep }))
  expect(set).toHaveBeenCalledWith(false)
  expect(localStorage.getItem('nexum.keepRunning')).toBe('off')
  expect(screen.queryByText(text.background)).toBeNull()
})
