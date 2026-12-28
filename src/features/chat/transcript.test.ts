/** Tests for the transcript reducer shared by live events and stored history. */
import { expect, test } from 'vitest'
import type { AgentEvent, StoredMessage } from '../../lib/api'
import type { Value } from '../../lib/bindings'
import {
  buildTranscript,
  contextUse,
  diffCounts,
  fromStored,
  sessionLine,
  type Item,
  type TimedEvent
} from './transcript'

/** Wraps events with increasing times. */
const timed = (...events: AgentEvent[]): TimedEvent[] =>
  events.map((event, i) => ({ event, at: 1000 + i }))
const user = (text: string): AgentEvent => ({ type: 'user_message', text, attachments: [] })
const delta = (text: string): AgentEvent => ({ type: 'text_delta', text })
const call = (id: string, name: string, input: Value): AgentEvent => ({
  type: 'tool_call',
  id,
  name,
  input
})
const result = (id: string, output: string, is_error = false): AgentEvent => ({
  type: 'tool_result',
  id,
  output,
  is_error
})
const request = (id: string, tool: string, input: Value = {}): AgentEvent => ({
  type: 'permission_request',
  id,
  tool,
  input
})
const turnEnd = (extra: Partial<Extract<AgentEvent, { type: 'turn_end' }>> = {}): AgentEvent => ({
  type: 'turn_end',
  cost_usd: null,
  is_error: false,
  duration_ms: null,
  context_tokens: null,
  context_window: null,
  ...extra
})
const usage = (pct: number | null): AgentEvent => ({
  type: 'usage',
  five_hour_pct: pct,
  five_hour_resets_at: null,
  seven_day_pct: null,
  seven_day_resets_at: null
})
/** Drops keys so two transcripts can be compared by content. */
const noKeys = (items: Item[]) => items.map((i) => ({ ...i, key: '' }))

test('text deltas merge into one text item', () => {
  const items = buildTranscript(timed(user('hi'), delta('Hel'), delta('lo'), turnEnd()))
  expect(items.map((i) => i.kind)).toEqual(['user', 'text', 'turn'])
  expect(items[1]).toMatchObject({ kind: 'text', text: 'Hello' })
})

test("a turn's tool calls share one fold, results fill their call", () => {
  const items = buildTranscript(
    timed(
      call('t1', 'Read', { file_path: '/p/src/a.rs' }),
      call('t2', 'Read', { file_path: 'C:\\p\\b.rs' }),
      result('t1', 'fn a()'),
      result('t2', 'nope', true),
      delta('Done'),
      call('t3', 'Bash', { command: 'cargo test' })
    )
  )
  expect(items.map((i) => i.kind)).toEqual(['worked', 'text'])
  const first = items[0] as Extract<Item, { kind: 'worked' }>
  expect(first.tools.map((t) => [t.summary, t.output, t.isError])).toEqual([
    ['a.rs', 'fn a()', false],
    ['b.rs', 'nope', true],
    ['cargo test', null, false]
  ])
})

test("a diff goes into the turn's fold and ends the current text", () => {
  const items = buildTranscript(
    timed(delta('a'), { type: 'diff', path: 'x.rs', unified: '+1' }, delta('b'))
  )
  expect(items.map((i) => i.kind)).toEqual(['text', 'worked', 'text', 'changes'])
  expect(workedOf(items).diffs.map((d) => d.path)).toEqual(['x.rs'])
})

test('permission states follow answers', () => {
  const items = buildTranscript(
    timed(
      request('p1', 'Bash'),
      request('p2', 'Edit'),
      request('p3', 'Write'),
      request('p4', 'Read'),
      { type: 'permission_answered', id: 'p1', decision: 'allow', automatic: false, answers: [] },
      {
        type: 'permission_answered',
        id: 'p2',
        decision: 'always_allow',
        automatic: false,
        answers: []
      },
      { type: 'permission_answered', id: 'p3', decision: 'deny', automatic: false, answers: [] },
      { type: 'permission_answered', id: 'p4', decision: 'allow', automatic: true, answers: [] }
    )
  )
  expect(items.map((i) => i.kind === 'permission' && [i.state, i.automatic])).toEqual([
    ['allowed', false],
    ['always', false],
    ['denied', false],
    ['allowed', true]
  ])
})

test('unanswered_permission_expires_after_exit', () => {
  const items = buildTranscript(timed(request('p1', 'Bash'), { type: 'exited', code: 0 }))
  expect(items[0]).toMatchObject({ kind: 'permission', state: 'expired' })
  const open = buildTranscript(timed(request('p1', 'Bash')))
  expect(open[0]).toMatchObject({ kind: 'permission', state: 'open' })
})

test('history_matches_live_stream', () => {
  const live = timed(user('hi'), delta('Hel'), delta('lo'), usage(31), turnEnd({ cost_usd: 0.04 }))
  const stored: StoredMessage[] = [
    { seq: 1, role: 'user', event: user('hi'), createdAt: 1 },
    { seq: 2, role: 'assistant', event: delta('Hello'), createdAt: 2 },
    { seq: 3, role: 'assistant', event: usage(31), createdAt: 3 },
    { seq: 4, role: 'assistant', event: turnEnd({ cost_usd: 0.04 }), createdAt: 4 }
  ]
  expect(noKeys(buildTranscript(fromStored(stored)))).toEqual(noKeys(buildTranscript(live)))
})

test('turn item carries cost, duration and last five-hour pct', () => {
  const items = buildTranscript(
    timed(usage(20), usage(31), turnEnd({ cost_usd: 0.04, duration_ms: 18000 }))
  )
  expect(items).toEqual([
    {
      kind: 'turn',
      key: '2',
      costUsd: 0.04,
      durationMs: 18000,
      fiveHourPct: 31,
      isError: false,
      folded: false
    }
  ])
  const withTools = buildTranscript(timed(call('t1', 'Read', {}), turnEnd()))
  expect(withTools[1]).toMatchObject({ kind: 'turn', folded: true })
})

test('resumed divider appears only after an exit', () => {
  const started = (model: string): AgentEvent => ({
    type: 'session_started',
    cli_session_id: 'c',
    model,
    commands: [],
    skills: [],
    models: [],
    modes: []
  })
  const items = buildTranscript(
    timed(started('opus'), delta('a'), { type: 'exited', code: 0 }, started('sonnet'))
  )
  expect(items.map((i) => i.kind)).toEqual(['text', 'resumed'])
  expect(items[1]).toMatchObject({ model: 'sonnet' })
})

test("error events become notices with the CLI's text", () => {
  const items = buildTranscript(timed({ type: 'error', message: 'No conversation found' }))
  expect(items).toEqual([{ kind: 'notice', key: '0', text: 'No conversation found' }])
})

test('odd_events_do_not_break_transcript', () => {
  const items = buildTranscript(
    timed(
      call('t1', 'Read', 'not an object'),
      call('t2', 'Mystery', null),
      delta(''),
      { type: 'unknown', raw: '{}' },
      result('nobody', 'orphan'),
      turnEnd({ duration_ms: null, context_tokens: null, context_window: null })
    )
  )
  expect(items.map((i) => i.kind)).toEqual(['worked', 'turn'])
  const tools = (items[0] as Extract<Item, { kind: 'worked' }>).tools
  expect(tools.map((t) => t.summary)).toEqual(['', ''])
  expect(JSON.stringify(items)).not.toContain('undefined')
  expect(items[1]).toMatchObject({ costUsd: null, durationMs: null, fiveHourPct: null })
})

test('sessionLine prefers a pending permission', () => {
  expect(
    sessionLine(buildTranscript(timed(delta('Tests green.\nMore'), request('p', 'Edit'))))
  ).toEqual({
    kind: 'needs',
    tool: 'Edit',
    asks: false
  })
  expect(sessionLine(buildTranscript(timed(delta('\n  Tests green.  \nMore'))))).toEqual({
    kind: 'text',
    text: 'Tests green.'
  })
  expect(sessionLine(buildTranscript(timed(delta('x'.repeat(100)))))).toEqual({
    kind: 'text',
    text: 'x'.repeat(80)
  })
  expect(sessionLine([])).toBeNull()
  // The list shows plain words, not Markdown's signs.
  const line = (text: string) => sessionLine(buildTranscript(timed(delta(text))))
  expect(line('## Done\nThe rest')).toEqual({ kind: 'text', text: 'Done' })
  expect(line('- The **answer** to `79` is [here](https://a.b)')).toEqual({
    kind: 'text',
    text: 'The answer to 79 is here'
  })
  expect(line('```ts\nconst a_b = 2 * 3 * 4')).toEqual({
    kind: 'text',
    text: 'const a_b = 2 * 3 * 4'
  })
  expect(line('---')).toBeNull()
})

test('thinking is a timed step of the fold, and the answer after it is one text', () => {
  const at = (event: AgentEvent, ms: number) => ({ event, at: ms })
  const thinking = (text: string): AgentEvent => ({ type: 'thinking', text })
  const events = [
    at(user('hi'), 1000),
    at(thinking('I '), 3000),
    at(usage(3), 3500),
    at(thinking('see.'), 4000),
    at(call('t1', 'Read', { file_path: '/p/a.rs' }), 5000),
    at(result('t1', 'x'), 9000),
    at(thinking('\n'), 9100)
  ]
  const live = workedOf(buildTranscript(events.slice(0, 4)))
  expect(live.thoughts).toEqual([{ key: '1', text: 'I see.', ms: 2500, after: 0, live: true }])
  const items = buildTranscript([...events, at(delta('Do'), 9200), at(delta('ne'), 9300)])
  expect(items.map((i) => i.kind)).toEqual(['user', 'worked', 'text'])
  expect(items[2]).toMatchObject({ text: 'Done' })
  expect(workedOf(items).thoughts).toMatchObject([{ live: false }])
  expect(workedOf(items).tools[0].ms).toBe(4000)
})

test('contextUse reads the last turn_end', () => {
  expect(contextUse(timed(turnEnd({ context_tokens: 220000, context_window: 1000000 })))).toEqual({
    used: 220000,
    total: 1000000
  })
  expect(
    contextUse(
      timed(turnEnd({ context_tokens: 1, context_window: 10 }), turnEnd({ context_tokens: 5 }))
    )
  ).toBeNull()
  expect(contextUse(timed(user('hi')))).toBeNull()
})

test('cli_view events become a divider', () => {
  const started: AgentEvent = {
    type: 'session_started',
    cli_session_id: 'c',
    model: 'opus',
    commands: [],
    skills: [],
    models: [],
    modes: []
  }
  const items = buildTranscript(
    timed(
      started,
      request('p1', 'Bash'),
      { type: 'exited', code: null },
      { type: 'cli_view' },
      user('back'),
      started
    )
  )
  // One divider for the switch; resuming after it is not a second "resumed" one.
  expect(items.map((i) => i.kind)).toEqual(['permission', 'cliView', 'user'])
  expect(items[0]).toMatchObject({ state: 'expired' })
})

const diff = (path: string, unified: string): AgentEvent => ({ type: 'diff', path, unified })
/** The one `worked` item in `items`. */
const workedOf = (items: Item[]) =>
  items.find((i) => i.kind === 'worked') as Extract<Item, { kind: 'worked' }>

test('tools of one turn fold into one worked item', () => {
  const items = buildTranscript(
    timed(
      user('go'),
      call('t1', 'Read', { file_path: '/p/a.rs' }),
      delta('Checking.'),
      call('t2', 'Bash', { command: 'cargo test' }),
      result('t2', 'ok'),
      delta('All green.'),
      turnEnd()
    )
  )
  expect(items.map((i) => i.kind)).toEqual(['user', 'worked', 'text', 'text', 'turn'])
  expect(workedOf(items).tools.map((t) => [t.summary, t.output])).toEqual([
    ['a.rs', null],
    ['cargo test', 'ok']
  ])
  expect(workedOf(items).key).toBe('1')
})

test('worked duration comes from turn end, else timestamps, else null', () => {
  const fromEnd = buildTranscript(
    timed(user('go'), call('t1', 'Read', {}), turnEnd({ duration_ms: 134000 }))
  )
  expect(workedOf(fromEnd).durationMs).toBe(134000)
  const fromTimes = buildTranscript([
    { event: user('go'), at: 1000 },
    { event: call('t1', 'Read', {}), at: 2000 },
    { event: turnEnd(), at: 6000 }
  ])
  expect(workedOf(fromTimes).durationMs).toBe(5000)
  const unknown = buildTranscript([
    { event: call('t1', 'Read', {}), at: 7 },
    { event: turnEnd(), at: 7 }
  ])
  expect(workedOf(unknown).durationMs).toBeNull()
})

test("running turn's fold is marked running", () => {
  const running = buildTranscript(timed(user('go'), call('t1', 'Read', {})))
  expect(workedOf(running).running).toBe(true)
  const ended = buildTranscript(timed(user('go'), call('t1', 'Read', {}), turnEnd()))
  expect(workedOf(ended).running).toBe(false)
  const exited = buildTranscript(
    timed(user('go'), call('t1', 'Read', {}), { type: 'exited', code: 0 })
  )
  expect(workedOf(exited).running).toBe(false)
})

test("changes sums the turn's diffs", () => {
  const items = buildTranscript(
    timed(
      user('go'),
      diff('a.rs', '@@ -1,1 +1,3 @@\n+a\n+b\n+c\n-d'),
      diff('b.rs', '@@ -0,0 +1,2 @@\n+x\n+y'),
      delta('Done.'),
      turnEnd()
    )
  )
  expect(items.map((i) => i.kind)).toEqual(['user', 'worked', 'text', 'changes', 'turn'])
  expect(workedOf(items).diffs.map((d) => d.path)).toEqual(['a.rs', 'b.rs'])
  expect(items[3]).toMatchObject({ kind: 'changes', files: 2, added: 5, removed: 1 })
  // A turn without diffs gets no card.
  const plain = buildTranscript(timed(user('go'), delta('Hi.'), turnEnd()))
  expect(plain.some((i) => i.kind === 'changes')).toBe(false)
})

test('changes lists each file once, newest name, with its counts and whether it is new', () => {
  const items = buildTranscript(
    timed(
      user('go'),
      diff('/p/src/a.rs', '@@ -1,1 +1,2 @@\n+a\n+b\n-d'),
      diff('/p/b.rs', '@@ -0,0 +1,2 @@\n+x\n+y'),
      diff('/p/src/a.rs', '@@ -4,1 +4,1 @@\n+e\n-f'),
      turnEnd()
    )
  )
  const card = items.find((i) => i.kind === 'changes')
  expect(card).toMatchObject({
    list: [
      { path: '/p/src/a.rs', name: 'a.rs', added: 3, removed: 2, created: false },
      { path: '/p/b.rs', name: 'b.rs', added: 2, removed: 0, created: true }
    ]
  })
  // Every diff, in order, for Undo.
  expect(card?.kind === 'changes' && card.diffs.map((d) => d.path)).toEqual([
    '/p/src/a.rs',
    '/p/b.rs',
    '/p/src/a.rs'
  ])
})

test('diffCounts ignores headers', () => {
  const unified = '--- a/x.rs\n+++ b/x.rs\n@@ -1,3 +1,2 @@\n-old\n+new\n--- dashes\n same'
  // "--- dashes" after the hunk header is a removed line "-- dashes", not a header.
  expect(diffCounts(unified)).toEqual({ added: 1, removed: 2 })
  expect(diffCounts('+1')).toEqual({ added: 1, removed: 0 })
})

test('turns survive a send while one is running', () => {
  const items = buildTranscript(
    timed(
      user('first'),
      call('a', 'Edit', { file_path: '/p/a.rs' }),
      diff('a.rs', '+1'),
      user('second'),
      call('b', 'Read', { file_path: '/p/b.rs' }),
      turnEnd({ duration_ms: 1000 }),
      call('c', 'Edit', { file_path: '/p/c.rs' }),
      diff('c.rs', '+1\n+2'),
      turnEnd({ duration_ms: 2000 })
    )
  )
  expect(items.map((i) => i.kind)).toEqual([
    'user',
    'worked',
    'user',
    'changes',
    'turn',
    'worked',
    'changes',
    'turn'
  ])
  const [one, two] = items.filter((i) => i.kind === 'worked')
  expect(one).toMatchObject({ running: false, durationMs: 1000 })
  expect(one.tools.map((t) => t.id)).toEqual(['a', 'b'])
  expect(two).toMatchObject({ running: false, durationMs: 2000 })
  expect(two.tools.map((t) => t.id)).toEqual(['c'])
  const [c1, c2] = items.filter((i) => i.kind === 'changes')
  expect(c1).toMatchObject({ files: 1, added: 1 })
  expect(c2).toMatchObject({ files: 1, added: 2 })
})

test('a send ends a turn that never got its end when no turn is open', () => {
  // Events before any user message (old history): the next send closes them.
  const items = buildTranscript(timed(call('a', 'Read', {}), user('next'), call('b', 'Read', {})))
  const [one, two] = items.filter((i) => i.kind === 'worked')
  expect(one).toMatchObject({ running: false })
  expect(two).toMatchObject({ running: true })
})

test('back-to-back cli_view events with no message between them show one divider', () => {
  const started: AgentEvent = {
    type: 'session_started',
    cli_session_id: 'c',
    model: 'opus',
    commands: [],
    skills: [],
    models: [],
    modes: []
  }
  const items = buildTranscript(
    timed(user('hi'), { type: 'cli_view' }, started, { type: 'cli_view' }, { type: 'cli_view' })
  )
  expect(items.map((i) => i.kind)).toEqual(['user', 'cliView'])
})

test("a tool's page goes after its fold, even when it comes late", () => {
  const app: AgentEvent = { type: 'mcp_app', id: 't1', server: 'charts', file: 'a/b' }
  const base = [user('draw'), call('t1', 'mcp__charts__draw', {}), result('t1', 'ok')]
  const kinds = (...events: AgentEvent[]) => buildTranscript(timed(...events)).map((i) => i.kind)
  expect(kinds(...base, delta('He'), app, delta('re'))).toEqual(['user', 'worked', 'app', 'text'])
  expect(kinds(...base, delta('Here'), turnEnd(), app).slice(0, 4)).toEqual([
    'user',
    'worked',
    'app',
    'text'
  ])
  expect(kinds(user('hi'), app)).toEqual(['user'])
})

test('a message stopped before it was read leaves the chat for the queue', () => {
  const items = buildTranscript(
    timed(user('one'), delta('Working'), user('two'), { type: 'not_read', count: 1, queued: true })
  )
  expect(items.map((i) => i.kind)).toEqual(['user', 'text', 'putBack'])
  expect(items[0]).toMatchObject({ text: 'one' })
})

test('one the agent may not have read says so until the user goes on', () => {
  const stopped = [user('one'), user('two'), { type: 'not_read', count: 1, queued: false } as const]
  const unread = (events: AgentEvent[]) =>
    buildTranscript(timed(...events)).flatMap((i) => (i.kind === 'user' ? [!!i.unread] : []))
  expect(unread(stopped)).toEqual([false, true])
  expect(unread([...stopped, user('three')])).toEqual([false, false, false])
})

/** The terminal closed; its talk could be read or not. */
const closed = (shown: boolean): AgentEvent => ({ type: 'cli_closed', shown, remembered: true })

test('what was said in the terminal stands between two dividers, with its times', () => {
  const items = buildTranscript([
    { event: { type: 'cli_view' }, at: 100 },
    { event: user('Test it too'), at: 150 },
    { event: { type: 'text_delta', text: 'Done.' }, at: 160 },
    { event: closed(true), at: 200 },
    { event: user('Thanks'), at: 300 }
  ])
  expect(items.map((i) => i.kind)).toEqual(['cliView', 'user', 'text', 'cliBack', 'user'])
  expect(items[0]).toMatchObject({ from: 100, to: 200, missing: null })
})

test('a terminal where nothing was said, or whose talk is not here, needs one divider', () => {
  const view = (at: number) => ({ event: { type: 'cli_view' } as AgentEvent, at })
  const quiet = buildTranscript([view(1), { event: closed(true), at: 2 }])
  expect(quiet).toMatchObject([{ kind: 'cliView', from: 1, to: 2, missing: null }])
  const unread = buildTranscript([
    view(1),
    { event: closed(false), at: 2 },
    view(3),
    { event: closed(false), at: 4 }
  ])
  expect(unread).toMatchObject([{ kind: 'cliView', from: 1, to: 4, missing: { remembered: true } }])
  // Still open.
  expect(buildTranscript([view(1)])).toMatchObject([{ kind: 'cliView', to: null }])
})

test('a cleared and a moved chat say so between the messages', () => {
  const items = buildTranscript(
    timed(user('hi'), { type: 'cleared' }, { type: 'moved', from: 'api', to: 'web' })
  )
  expect(items.slice(-2)).toMatchObject([
    { kind: 'cleared' },
    { kind: 'moved', from: 'api', to: 'web' }
  ])
})
