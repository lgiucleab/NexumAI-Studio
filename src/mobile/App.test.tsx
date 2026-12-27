/** Tests for the phone app's screens, driven through a fake link to the desktop. */
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import en from '../i18n/en.json'
import type { NoAlerts, PushTarget } from './alerts'
import { App } from './App'
import type { Handlers, SessionRow } from './link'

/** A fake connector: records what the app sends and lets the test talk back. */
function fake() {
  const sent: object[] = []
  let h: Handlers | null = null
  const connect = (handlers: Handlers) => {
    h = handlers
    return { send: (m: object) => void sent.push(m), close: () => {} }
  }
  const say = (m: object) => act(() => h!.onMessage(m as never))
  const state = (s: Parameters<Handlers['onState']>[0]) => act(() => h!.onState(s))
  return { connect, sent, say, state }
}

const row = (id: string, state: SessionRow['state'], at: number): SessionRow => ({
  id,
  title: `Session ${id}`,
  project: 'nexum',
  client: 'claude',
  color: '#d97757',
  state,
  line: `line ${id}`,
  at
})

test('no key shows pairing help', () => {
  render(<App connect={null} />)
  expect(screen.getByText(en.mobile.pairTitle)).toBeInTheDocument()
})

test('a pasted pairing link pairs the phone, and a wrong one says so', async () => {
  const pair = vi.fn(async (link: string) => link.endsWith('#good'))
  render(<App connect={null} onPair={pair} />)
  const box = screen.getByRole('textbox', { name: en.mobile.link })
  await userEvent.type(box, 'https://x/m/#bad')
  await userEvent.click(screen.getByRole('button', { name: en.mobile.connect }))
  expect(await screen.findByRole('alert')).toHaveTextContent(en.mobile.badLink)
  await userEvent.clear(box)
  await userEvent.type(box, 'https://x/m/#good')
  await userEvent.click(screen.getByRole('button', { name: en.mobile.connect }))
  expect(pair).toHaveBeenLastCalledWith('https://x/m/#good')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a phone that is not allowed yet shows only the number to compare', async () => {
  const f = fake()
  render(<App connect={f.connect} number="123 456" />)
  await f.state('online')
  await f.say({ type: 'waiting' })
  expect(screen.getByText(en.mobile.waitTitle)).toBeInTheDocument()
  expect(screen.getByText('123 456')).toBeInTheDocument()
  // Allowed: the computer answers with the chats.
  await f.say({ type: 'sessions', sessions: [row('a', 'idle', 1)] })
  expect(screen.queryByText(en.mobile.waitTitle)).toBeNull()
  expect(screen.getByText('Session a')).toBeInTheDocument()
})

test('the sessions list puts waiting ones first', async () => {
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('online')
  expect(f.sent).toContainEqual({ type: 'sessions' })
  await f.say({ type: 'sessions', sessions: [row('a', 'idle', 2), row('b', 'waiting', 1)] })
  const titles = screen.getAllByRole('button').map((b) => b.textContent ?? '')
  expect(titles.findIndex((x) => x.includes('Session b'))).toBeLessThan(
    titles.findIndex((x) => x.includes('Session a'))
  )
  expect(screen.getByText(en.mobile.online)).toBeInTheDocument()
})

test('opening a session asks for its history, shows it, and sends', async () => {
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('online')
  await f.say({ type: 'sessions', sessions: [row('b', 'waiting', 1)] })
  await userEvent.click(screen.getByRole('button', { name: /Session b/ }))
  expect(f.sent).toContainEqual({ type: 'history', id: 'b' })
  await f.say({
    type: 'history',
    id: 'b',
    events: [{ type: 'user_message', text: 'hello from the desk', attachments: [] }]
  })
  expect(screen.getByText('hello from the desk')).toBeInTheDocument()
  await f.say({ type: 'event', id: 'b', event: { type: 'text_delta', text: 'live reply' } })
  expect(screen.getByText('live reply')).toBeInTheDocument()
  await userEvent.type(screen.getByRole('textbox'), 'run the tests')
  await userEvent.click(screen.getByRole('button', { name: en.mobile.send }))
  expect(f.sent).toContainEqual({ type: 'send', id: 'b', text: 'run the tests' })
})

test('offline and unpaired states are shown', async () => {
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('offline')
  expect(screen.getByText(en.mobile.offline)).toBeInTheDocument()
  await f.state('unpaired')
  expect(screen.getByText(en.mobile.pairTitle)).toBeInTheDocument()
})

test('the bell asks for alerts and sends where they go, until the computer has it', async () => {
  const f = fake()
  const target = { endpoint: 'https://web.push.apple.com/a', p256dh: 'k', auth: 's' }
  const alerts = vi.fn(async (_key: string): Promise<PushTarget | NoAlerts> => target)
  render(<App connect={f.connect} askAlerts={alerts} />)
  await f.state('online')
  // An older computer knows nothing about alerts.
  expect(screen.queryByRole('button', { name: en.mobile.alerts })).toBeNull()
  await f.say({ type: 'welcome', pushKey: 'PUB', alerts: false })
  alerts.mockResolvedValueOnce('alertsHome')
  await userEvent.click(screen.getByRole('button', { name: en.mobile.alerts }))
  expect(await screen.findByRole('alert')).toHaveTextContent(en.mobile.alertsHome)
  await userEvent.click(screen.getByRole('button', { name: en.mobile.alerts }))
  expect(alerts).toHaveBeenLastCalledWith('PUB')
  expect(f.sent.at(-1)).toEqual({
    type: 'push',
    ...target,
    texts: { ask: en.mobile.waiting, done: en.mobile.finished, failed: en.mobile.ended }
  })
  expect(screen.queryByRole('button', { name: en.mobile.alerts })).toBeNull()
})

test('an alert that was tapped opens its chat', async () => {
  const f = fake()
  render(<App connect={f.connect} chat="b" />)
  await f.state('online')
  await f.say({ type: 'sessions', sessions: [row('b', 'waiting', 1)] })
  expect(f.sent).toContainEqual({ type: 'history', id: 'b' })
  expect(screen.getByText('Session b')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: en.mobile.back })).toBeInTheDocument()
})

test('errors from the desktop show translated', async () => {
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('online')
  await f.say({ type: 'error', code: 'session.busy' })
  expect(screen.getByRole('alert')).toHaveTextContent(en.errors.session.busy)
})

test('writing is told to the computer, and its writing shows here in the open chat only', async () => {
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('online')
  await f.say({ type: 'sessions', sessions: [row('a', 'idle', 2), row('b', 'idle', 1)] })
  await userEvent.click(screen.getByRole('button', { name: /Session a/ }))
  await userEvent.type(screen.getByRole('textbox'), 'hi')
  expect(f.sent.filter((m) => 'on' in m)).toEqual([{ type: 'typing', id: 'a', on: true }])
  await userEvent.click(screen.getByRole('button', { name: en.mobile.send }))
  expect(f.sent.at(-1)).toEqual({ type: 'typing', id: 'a', on: false })

  await f.say({ type: 'typing', id: 'b', on: true })
  expect(screen.queryByText(en.mobile.writing)).toBeNull()
  await f.say({ type: 'typing', id: 'a', on: true })
  expect(screen.getByText(en.mobile.writing)).toBeInTheDocument()
  // The sign belongs to the chat it was shown in.
  await userEvent.click(screen.getByRole('button', { name: en.mobile.back }))
  await userEvent.click(screen.getByRole('button', { name: /Session b/ }))
  expect(screen.queryByText(en.mobile.writing)).toBeNull()
})
