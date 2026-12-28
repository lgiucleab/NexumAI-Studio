/** Tests for the phone app's screens, driven through a fake link to the desktop. */
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, beforeEach, expect, test, vi } from 'vitest'
import en from '../i18n/en.json'
import type { NoAlerts, PushTarget } from './alerts'
import { App } from './App'
import type { Keep } from './keep'
import type { Handlers, SessionRow } from './link'
import type { Outgoing } from './outbox'

/** Makes the window `width` px wide. */
const setWidth = (width: number) =>
  (
    window as unknown as { happyDOM: Window & { setViewport(v: object): void } }
  ).happyDOM.setViewport({
    width
  })
beforeEach(() => setWidth(390))
afterAll(() => setWidth(1024))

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
  // Word by word, as on the computer.
  await waitFor(() => expect(document.body).toHaveTextContent('live reply'))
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

/** A store that keeps values as they are. */
function keeping(all: Record<string, unknown> = {}) {
  const map = new Map(Object.entries(all))
  const keep: Keep = {
    get: async <T,>(k: string) => (map.get(k) as T) ?? null,
    put: async (k, v) => void map.set(k, v),
    drop: async (k) => void map.delete(k),
    names: async () => [...map.keys()],
    wipe: async () => map.clear()
  }
  return { map, keep }
}

/** A computer that answers questions with `answers`, by what is asked; `[code]` refuses. */
function computer(answers: Record<string, unknown>) {
  const f = fake()
  const asked = (what: string) =>
    f.sent.filter((m) => (m as { what?: string }).what === what) as Record<string, unknown>[]
  let done = 0
  /** Answers what was asked since the last time, until nothing new is asked. */
  const answer = async () => {
    while (done < f.sent.length) {
      const q = f.sent[done++] as { type: string; what: string; rid: string }
      if (q.type === 'ask' && q.what in answers) {
        const a = answers[q.what]
        const said = Array.isArray(a) ? { error: a[0] } : { value: a }
        await f.say({ type: 'reply', rid: q.rid, ...said })
      }
    }
  }
  const online = async (rows = [row('a', 'idle', 1)]) => {
    await f.state('online')
    await f.say({ type: 'welcome', pushKey: null, alerts: true, computer: 'Studio' })
    await f.say({ type: 'sessions', sessions: rows })
    await answer()
  }
  const click = async (name: string | RegExp) => {
    await userEvent.click(screen.getByRole('button', { name }))
    await answer()
  }
  return { ...f, asked, answer, online, click }
}

const facts = {
  account: 'acc',
  model: 'opus',
  mode: null,
  modes: ['plan', null],
  queue: [{ id: 'q1', text: 'then the README', photos: 0 }],
  paused: false
}

test('an older computer gets no buttons it would not answer', async () => {
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('online')
  await f.say({ type: 'welcome', pushKey: null, alerts: true })
  await f.say({ type: 'sessions', sessions: [row('a', 'idle', 1)] })
  expect(screen.queryByRole('button', { name: en.mobile.newChat })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /Session a/ }))
  expect(screen.queryByRole('button', { name: en.mobile.changes })).toBeNull()
  await userEvent.type(screen.getByRole('textbox'), 'hi')
  await userEvent.click(screen.getByRole('button', { name: en.mobile.send }))
  expect(f.sent).toContainEqual({ type: 'send', id: 'a', text: 'hi' })
})

test('a chat starts with what the last one used, and opens', async () => {
  const pc = computer({
    options: {
      projects: [
        { id: 'p1', name: 'shop' },
        { id: 'p2', name: 'site' }
      ],
      accounts: [{ id: 'acc', name: 'Work', client: 'claude' }],
      last: { project: 'p2', account: 'acc', model: 'opus' }
    },
    models: { main: ['opus', 'sonnet'], more: [] },
    create: { id: 'new', error: null }
  })
  render(<App connect={pc.connect} />)
  await pc.online()
  expect(screen.getByText('Studio')).toBeInTheDocument()
  await pc.click(en.mobile.newChat)
  expect(screen.getByRole('button', { name: en.mobile.start })).toBeDisabled()
  await userEvent.selectOptions(screen.getByLabelText(en.mobile.model), 'sonnet')
  await userEvent.click(screen.getByRole('switch', { name: en.mobile.apart }))
  await userEvent.type(screen.getByLabelText(en.mobile.text), 'Fix it')
  await pc.click(en.mobile.start)
  expect(pc.asked('create')[0]).toMatchObject({
    project: 'p2',
    account: 'acc',
    model: 'sonnet',
    worktree: true,
    text: 'Fix it'
  })
  expect(pc.sent).toContainEqual({ type: 'history', id: 'new' })
})

test('a busy chat stops, queues, and drops what waits', async () => {
  const pc = computer({ chat: facts, stop: null, unqueue: null, send: { queued: true } })
  render(<App connect={pc.connect} />)
  await pc.online([row('a', 'working', 1)])
  await pc.click(/Session a/)
  expect(screen.getByText('then the README')).toBeInTheDocument()
  await pc.click(en.mobile.unqueue)
  expect(pc.asked('unqueue')[0]).toMatchObject({ id: 'a', item: 'q1' })
  await pc.click(en.mobile.stop)
  expect(pc.asked('stop')).toHaveLength(1)
  await userEvent.type(screen.getByRole('textbox', { name: en.mobile.toQueue }), 'and this')
  await pc.click(en.mobile.send)
  expect(pc.asked('send')[0]).toMatchObject({ id: 'a', text: 'and this', photos: [] })
})

test('only modes that ask as much are offered, and a refusal is told', async () => {
  const pc = computer({
    chat: { ...facts, queue: [] },
    models: { main: ['opus'], more: ['old'] },
    set: ['phone.mode']
  })
  render(<App connect={pc.connect} />)
  await pc.online()
  await pc.click(/Session a/)
  await pc.click(en.chat.options.ask)
  expect(screen.queryByRole('radio', { name: en.chat.options.acceptEdits })).toBeNull()
  await userEvent.click(screen.getByRole('radio', { name: en.chat.options.plan }))
  await pc.answer()
  expect(pc.asked('set')[0]).toMatchObject({ id: 'a', model: 'opus', mode: 'plan' })
  expect(screen.getByText(en.errors.phone.mode)).toBeInTheDocument()
})

test('without a connection the chats of the last time show, and a message waits', async () => {
  const at = Date.now()
  const event = { type: 'user_message', text: 'from before', attachments: [] }
  const { map, keep } = keeping({
    list: { sessions: [row('a', 'working', 1)], computer: 'Studio', at },
    'chat:a': { events: [{ event, at: 0 }], at }
  })
  const pc = computer({ chat: facts, send: { queued: false } })
  render(<App connect={pc.connect} keep={keep} />)
  await pc.state('connecting')
  await userEvent.click(await screen.findByRole('button', { name: /Session a/ }))
  expect(await screen.findByText('from before')).toBeInTheDocument()
  expect(await screen.findByText(/No connection/, {}, { timeout: 3000 })).toBeInTheDocument()
  await userEvent.type(screen.getByRole('textbox'), 'later')
  await userEvent.click(screen.getByRole('button', { name: en.mobile.send }))
  expect(screen.getByText(en.mobile.unsent)).toBeInTheDocument()
  expect([...map.keys()].filter((k) => k.startsWith('out:'))).toHaveLength(1)
  await pc.online()
  await pc.answer()
  expect(pc.asked('send').map((m) => m.text)).toEqual(['later'])
  expect(screen.queryByText('later')).toBeNull()
  // Removed on the computer: nothing stays here.
  await pc.state('unpaired')
  expect(screen.getByText(en.mobile.pairTitle)).toBeInTheDocument()
  expect(map.size).toBe(0)
})

test('a message the computer refuses stays, and goes again', async () => {
  const { map, keep } = keeping()
  const pc = computer({ chat: { ...facts, queue: [] }, send: ['session.in_cli_view'] })
  render(<App connect={pc.connect} keep={keep} />)
  await pc.online()
  await pc.click(/Session a/)
  await userEvent.type(screen.getByRole('textbox'), 'hello')
  await pc.click(en.mobile.send)
  expect(screen.getByText(en.errors.session.in_cli_view)).toBeInTheDocument()
  await pc.click(en.mobile.again)
  expect(pc.asked('send')).toHaveLength(2)
  expect(new Set(pc.asked('send').map((m) => m.rid)).size).toBe(2)
  const out = [...map].filter(([k]) => k.startsWith('out:')).map(([, o]) => o as Outgoing)
  expect(out.map((o) => o.text)).toEqual(['hello'])
})

const changes = {
  branch: 'main',
  ahead: 0,
  pushed: true,
  remote: true,
  more: 0,
  files: [{ path: 'src/a.ts', code: 'M', added: 2, removed: 1 }]
}

test('changes are read, commented on, and sent to the agent as one message', async () => {
  const lines = [
    { kind: '-', old: 1, new: null, text: 'before' },
    { kind: '+', old: null, new: 1, text: 'after' }
  ]
  const pc = computer({
    chat: facts,
    changes,
    diff: { binary: false, lines, cut: true },
    send: null
  })
  render(<App connect={pc.connect} />)
  await pc.online()
  await pc.click(/Session a/)
  await pc.click(en.mobile.changes)
  await pc.click(/src\/a\.ts/)
  expect(pc.asked('diff')[0]).toMatchObject({ id: 'a', path: 'src/a.ts' })
  expect(screen.getByText(en.mobile.cut)).toBeInTheDocument()
  await userEvent.click(screen.getAllByRole('button', { name: 'Comment on line 1' })[1])
  await userEvent.type(screen.getByRole('textbox'), 'Why?')
  await pc.click(en.review.addComment)
  await pc.click('Send 1 comment to Claude')
  expect(pc.asked('send')[0].text).toContain('- src/a.ts:1\n  `after`\n  Why?')
})

test('a commit has its own step, names the files seen, and pushes after it', async () => {
  const pc = computer({ chat: facts, changes, commit: null, push: null })
  render(<App connect={pc.connect} />)
  await pc.online()
  await pc.click(/Session a/)
  await pc.click(en.mobile.changes)
  await pc.click(en.mobile.commit)
  expect(pc.asked('commit')).toHaveLength(0)
  expect(screen.getByRole('button', { name: 'Commit and push to main' })).toBeDisabled()
  await userEvent.type(screen.getByRole('textbox', { name: en.mobile.text }), 'fix: it')
  await pc.click('Commit and push to main')
  expect(pc.asked('commit')[0]).toMatchObject({ message: 'fix: it', paths: ['src/a.ts'] })
  expect(pc.asked('push')).toHaveLength(1)
  expect(screen.getByText(en.mobile.committedPushed)).toBeInTheDocument()
})

test('a refused commit pushes nothing', async () => {
  const pc = computer({ chat: facts, changes, commit: ['phone.changed'], push: null })
  render(<App connect={pc.connect} />)
  await pc.online()
  await pc.click(/Session a/)
  await pc.click(en.mobile.changes)
  await pc.click(en.mobile.commit)
  await userEvent.type(screen.getByRole('textbox', { name: en.mobile.text }), 'x')
  await pc.click('Commit and push to main')
  expect(pc.asked('push')).toHaveLength(0)
  expect(screen.getByText(en.errors.phone.changed)).toBeInTheDocument()
})

test('the pull request is read, commented on, and merged after a question', async () => {
  const pr = {
    number: 42,
    url: '',
    title: 'Sooner',
    base: 'main',
    state: 'open',
    checks: 'passing',
    runs: []
  }
  const merge = {
    methods: ['squash', 'rebase'],
    ready: true,
    conflicts: false,
    queue: false,
    queued: false,
    automatic: false,
    canAutomatic: false,
    head: 'abc'
  }
  const comments = [
    { id: 'c', author: 'sam', body: 'And the admin page?', at: '2026-12-28T10:00:00Z' }
  ]
  const page = { pr, branch: 'fix', body: 'Refreshes it.', comments, added: 3, removed: 1, merge }
  const pc = computer({ chat: facts, pr: page, prComment: null, prMerge: null })
  render(<App connect={pc.connect} />)
  await pc.online()
  await pc.click(/Session a/)
  await pc.click(en.pr.title)
  expect(screen.getByText('Pull request 42 · open')).toBeInTheDocument()
  expect(screen.getByText('And the admin page?')).toBeInTheDocument()
  await userEvent.type(screen.getByRole('textbox'), 'Yes')
  await pc.click(en.mobile.sendComment)
  expect(pc.asked('prComment')[0]).toMatchObject({ id: 'a', text: 'Yes' })
  await pc.click(en.mobile.merge)
  expect(pc.asked('prMerge')).toHaveLength(0)
  await pc.click(en.stack.method.squash)
  expect(pc.asked('prMerge')[0]).toMatchObject({ id: 'a', head: 'abc', method: 'squash' })
})

test('on a tablet the list stays beside the chat', async () => {
  setWidth(1024)
  const f = fake()
  render(<App connect={f.connect} />)
  await f.state('online')
  await f.say({ type: 'sessions', sessions: [row('a', 'idle', 1), row('b', 'idle', 2)] })
  expect(screen.getByText(en.mobile.pick)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /Session a/ }))
  expect(screen.getByRole('button', { name: /Session b/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: en.mobile.back })).toBeNull()
})
