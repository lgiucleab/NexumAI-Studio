/** Tests for leaving the app: what is said the first time, and what ends when. */
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import type { Work } from '../../lib/api'

const none = { agents: 0, terminals: 0 }
let work: Work
/** Whether the icon beside the clock is there. */
let icon = true
const done: string[] = []
vi.mock('../../lib/api', async (orig) => ({
  ...(await orig<object>()),
  backgroundWork: async () => work,
  backgroundStop: async () => void done.push('stop'),
  quitCompletely: async () => void done.push('all'),
  trayHide: async () => {
    done.push('hide')
    return icon
  },
  windowShow: async () => {}
}))
vi.mock('@tauri-apps/plugin-process', () => ({ exit: async () => void done.push('exit') }))
let closing: ((e: { preventDefault: () => void }) => Promise<void>) | null = null
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (fn: typeof closing) => {
      closing = fn
      return () => (closing = null)
    }
  })
}))

const { default: en } = await import('../../i18n/en.json')
await import('../../i18n')
const { useKeepRunning } = await import('../../lib/terminal/keepRunning')
const { useTray } = await import('../tray/store')
const { askQuitAll, quit, startQuit, useQuit } = await import('./store')
const { QuitDialog } = await import('./QuitDialog')
const button = (name: string) => screen.getByRole('button', { name })

beforeEach(() => {
  localStorage.clear()
  done.length = 0
  work = {
    all: { agents: 2, terminals: 3 },
    background: { agents: 2, terminals: 3 },
    version: 5
  }
  useQuit.setState({ asked: null, told: false })
  useKeepRunning.setState({ on: true })
})

test('the first quit with agents at work says that they go on, once', async () => {
  render(<QuitDialog />)
  await act(quit)
  expect(done).toEqual([])
  expect(screen.getByText('2 agents keep working')).toBeInTheDocument()
  await userEvent.click(button(en.quit.first.ok))
  await act(quit)
  expect(done).toEqual(['exit', 'exit'])
})

test('nothing is said when no agent goes on', async () => {
  work.background = { ...none, terminals: 3 }
  await quit()
  work.background = { agents: 1, terminals: 0 }
  useKeepRunning.setState({ on: false })
  await quit()
  expect(done).toEqual(['exit', 'exit'])
  expect(useQuit.getState().asked).toBeNull()
})

test('Quit Completely names what stops, from the first question too', async () => {
  render(<QuitDialog />)
  await act(quit)
  await userEvent.click(button(en.quit.completely))
  expect(await screen.findByText(en.quit.all.title)).toBeInTheDocument()
  expect(screen.getByText('2 agents · 3 terminals')).toBeInTheDocument()
  // A key pressed by habit ends nothing.
  await waitFor(() => expect(button(en.quit.cancel)).toHaveFocus())
  await userEvent.click(button(en.quit.all.confirm))
  expect(done).toEqual(['all'])
})

test('Quit Completely with nothing at work just quits', async () => {
  work.all = none
  await askQuitAll()
  expect(done).toEqual(['all'])
})

test('closing the window says it too, and closes when there is nothing to say', async () => {
  const stop = startQuit()
  await Promise.resolve()
  const preventDefault = vi.fn()
  await closing?.({ preventDefault })
  expect(preventDefault).toHaveBeenCalledTimes(1)
  work.background = none
  await closing?.({ preventDefault })
  expect(preventDefault).toHaveBeenCalledTimes(1)
  stop()
})

test('with "keep running" on, closing only hides the window, unless there is no icon', async () => {
  const stop = startQuit()
  await Promise.resolve()
  useTray.setState({ keep: true })
  const preventDefault = vi.fn()
  await closing?.({ preventDefault })
  expect(preventDefault).toHaveBeenCalledTimes(1)
  expect(useQuit.getState().asked).toBeNull()
  icon = false
  work.background = none
  await closing?.({ preventDefault })
  expect(preventDefault).toHaveBeenCalledTimes(1)
  expect(done).toEqual(['hide', 'hide'])
  useTray.setState({ keep: false })
  stop()
})
