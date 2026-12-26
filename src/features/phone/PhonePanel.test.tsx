/** Tests for the Phone page's steps: turning phone control on and off, and pairing. */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { PhoneStatus } from '../../lib/api'

const off: PhoneStatus = {
  enabled: false,
  signedIn: true,
  link: null,
  qrSvg: null,
  number: null,
  phones: []
}
const on: PhoneStatus = {
  enabled: true,
  signedIn: true,
  link: 'https://x/m/#k',
  qrSvg: '<svg></svg>',
  number: '123 456',
  phones: [{ name: 'iPhone · Safari', connected: true }]
}
const api = {
  phoneStatus: vi.fn(async () => off),
  phoneEnable: vi.fn(async () => on),
  phoneDisable: vi.fn(async () => off)
}
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...api }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

const { PhonePanel } = await import('./PhonePanel')

beforeEach(() => vi.clearAllMocks())

test('off shows the steps, without a code or a number', async () => {
  render(<PhonePanel onSignIn={() => {}} />)
  expect(await screen.findByRole('button', { name: en.phone.turnOn })).toBeEnabled()
  expect(screen.getByText(en.phone.step3)).toBeInTheDocument()
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('img', { name: en.phone.qr })).toBeNull()
})

test('turning on shows the QR, the number and the phones', async () => {
  render(<PhonePanel onSignIn={() => {}} />)
  await userEvent.click(await screen.findByRole('button', { name: en.phone.turnOn }))
  expect(api.phoneEnable).toHaveBeenCalled()
  expect(await screen.findByRole('img', { name: en.phone.qr })).toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('123 456')
  expect(screen.getByText('iPhone · Safari')).toBeInTheDocument()
  expect(screen.getByText(en.phone.connected)).toBeInTheDocument()
})

test('a phone that goes quiet stops showing as connected', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  api.phoneStatus.mockResolvedValueOnce(on)
  render(<PhonePanel onSignIn={() => {}} />)
  expect(await screen.findByText(en.phone.connected)).toBeInTheDocument()
  // No event says a phone left: the open dialog looks again by itself.
  api.phoneStatus.mockResolvedValueOnce({
    ...on,
    phones: [{ name: 'iPhone · Safari', connected: false }]
  })
  await vi.advanceTimersByTimeAsync(16_000)
  expect(await screen.findByText(en.phone.notConnected)).toBeInTheDocument()
  vi.useRealTimers()
})

test('forget asks the backend to pair again', async () => {
  api.phoneStatus.mockResolvedValueOnce(on)
  render(<PhonePanel onSignIn={() => {}} />)
  await userEvent.click(await screen.findByRole('button', { name: en.phone.forget }))
  await waitFor(() => expect(api.phoneEnable).toHaveBeenCalled())
  expect(api.phoneDisable).toHaveBeenCalled()
})

test('not signed in offers sign-in', async () => {
  api.phoneStatus.mockResolvedValueOnce({ ...off, signedIn: false })
  const onSignIn = vi.fn()
  render(<PhonePanel onSignIn={onSignIn} />)
  await userEvent.click(await screen.findByRole('button', { name: en.phone.signIn }))
  expect(onSignIn).toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: en.phone.turnOn })).toBeNull()
})
