/** Tests for the ☕ segment: Orca's On / Agent / Off, keep the screen on, and the saved choice. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'

const set = vi.fn(async (mode: string, screen: boolean) => ({
  mode,
  screen,
  active: mode === 'on'
}))
vi.mock('../../lib/api', () => ({ keepAwakeSet: (m: string, s: boolean) => set(m, s) }))
vi.mock('../../lib/ipc', () => ({ listenTo: async () => () => {} }))

const { default: en } = await import('../../i18n/en.json')
const { loadAwake, useAwake } = await import('./awake')
const { KeepAwake } = await import('./KeepAwake')

beforeEach(() => {
  localStorage.clear()
  set.mockClear()
  useAwake.setState(loadAwake())
})

test('it works while an agent does unless the user chose otherwise', () => {
  expect(loadAwake()).toEqual({ mode: 'agent', screen: false, active: false })
  localStorage.setItem('nexum.keepAwake', JSON.stringify({ mode: 'off', screen: true }))
  expect(loadAwake()).toEqual({ mode: 'off', screen: true, active: false })
})

test('nothing shows while it is off', () => {
  useAwake.setState({ mode: 'off' })
  const { container } = render(<KeepAwake />)
  expect(container).toBeEmptyDOMElement()
})

test('choosing On sends it, saves it and shows it as active', async () => {
  useAwake.setState({ mode: 'agent', active: false })
  const user = userEvent.setup()
  render(<KeepAwake />)
  const button = screen.getByRole('button', { name: /Keep computer awake: Idle/ })
  await user.click(button)
  screen.getByRole('menuitemradio', { name: /^On/ }).focus()
  await user.keyboard('{Enter}')
  expect(set).toHaveBeenLastCalledWith('on', false)
  expect(loadAwake()).toMatchObject({ mode: 'on', screen: false })
  const on = await screen.findByRole('button', { name: /Keep computer awake: On/ })
  expect(useAwake.getState().active).toBe(true)
  expect(on).toHaveTextContent(en.statusBar.awake.keeps)
})

test('Agent mode reads Idle until a chat runs, and the screen choice can be turned on', async () => {
  useAwake.setState({ mode: 'agent', active: false })
  const user = userEvent.setup()
  render(<KeepAwake />)
  const button = screen.getByRole('button', { name: /Keep computer awake: Idle/ })
  // It doesn't claim to keep the computer awake while it doesn't.
  expect(button).not.toHaveTextContent(en.statusBar.awake.keeps)
  await user.click(button)
  screen.getByRole('menuitemcheckbox', { name: /Keep the screen on/ }).focus()
  await user.keyboard('{Enter}')
  expect(set).toHaveBeenLastCalledWith('agent', true)
})
