/** Tests for the Phone page: adding a phone, allowing it by its number, and removing it. */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import en from '../../i18n/en.json'
import type { PhoneStatus } from '../../lib/api'

const off: PhoneStatus = { signedIn: true, code: null, phones: [] }
const code: PhoneStatus = {
  ...off,
  code: { id: 7, link: 'https://x/m/#k', qrSvg: '<svg></svg>' }
}
const phone = {
  id: 1,
  name: 'iPhone · Safari',
  number: null,
  shared: false,
  connected: true,
  seen: 0,
  alerts: false
}
const waits: PhoneStatus = {
  ...off,
  phones: [{ ...phone, id: 7, name: 'Android · Chrome', number: '123 456' }]
}
const on: PhoneStatus = { ...off, phones: [phone] }
const api = {
  phoneStatus: vi.fn(async () => off),
  phoneAdd: vi.fn(async () => code),
  phoneAllow: vi.fn(async (_id: number) => on),
  phoneRemove: vi.fn(async (_id: number) => off)
}
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<object>()), ...api }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

const { PhonePanel } = await import('./PhonePanel')

beforeEach(() => vi.clearAllMocks())

test('adding a phone shows its code, and closing it voids the code', async () => {
  render(<PhonePanel onSignIn={() => {}} />)
  await userEvent.click(await screen.findByRole('button', { name: en.phone.add }))
  expect(await screen.findByRole('img', { name: en.phone.qr })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: en.phone.add })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: en.common.close }))
  expect(api.phoneRemove).toHaveBeenCalledWith(7)
})

test('a phone that waits is allowed or refused next to its number', async () => {
  api.phoneStatus.mockResolvedValue(waits)
  render(<PhonePanel onSignIn={() => {}} />)
  const card = await screen.findByRole('alert')
  expect(card).toHaveTextContent('Android · Chrome')
  expect(card).toHaveTextContent('123 456')
  await userEvent.click(screen.getByRole('button', { name: en.phone.deny }))
  expect(api.phoneRemove).toHaveBeenCalledWith(7)
  api.phoneRemove.mockClear()
  api.phoneStatus.mockResolvedValue(off)
})

test('allowing a phone puts it in the list', async () => {
  api.phoneStatus.mockResolvedValueOnce(waits)
  render(<PhonePanel onSignIn={() => {}} />)
  await userEvent.click(await screen.findByRole('button', { name: en.phone.allow }))
  expect(api.phoneAllow).toHaveBeenCalledWith(7)
  expect(await screen.findByText('iPhone · Safari')).toBeInTheDocument()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('one phone is removed by its own button', async () => {
  api.phoneStatus.mockResolvedValueOnce({
    ...off,
    phones: [phone, { ...phone, id: 2, name: '', shared: true }]
  })
  render(<PhonePanel onSignIn={() => {}} />)
  expect(await screen.findByText(en.phone.shared)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: `${en.common.remove} iPhone · Safari` }))
  expect(api.phoneRemove).toHaveBeenCalledWith(1)
})

test('five phones are the most', async () => {
  api.phoneStatus.mockResolvedValueOnce({
    ...off,
    phones: [1, 2, 3, 4, 5].map((id) => ({ ...phone, id }))
  })
  render(<PhonePanel onSignIn={() => {}} />)
  expect(await screen.findByRole('button', { name: en.phone.add })).toBeDisabled()
})

test('a phone that goes quiet stops showing as connected', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  api.phoneStatus.mockResolvedValueOnce(on)
  render(<PhonePanel onSignIn={() => {}} />)
  expect(await screen.findByText(en.phone.connected)).toBeInTheDocument()
  // No event says a phone left: the open page looks again by itself.
  api.phoneStatus.mockResolvedValueOnce({ ...off, phones: [{ ...phone, connected: false }] })
  await vi.advanceTimersByTimeAsync(16_000)
  expect(await screen.findByText(en.phone.notConnected)).toBeInTheDocument()
  vi.useRealTimers()
})

test('not signed in offers sign-in', async () => {
  api.phoneStatus.mockResolvedValueOnce({ ...off, signedIn: false })
  const onSignIn = vi.fn()
  render(<PhonePanel onSignIn={onSignIn} />)
  await userEvent.click(await screen.findByRole('button', { name: en.phone.signIn }))
  expect(onSignIn).toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: en.phone.add })).toBeNull()
})
