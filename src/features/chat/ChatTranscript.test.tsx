/** Tests for the scrolling transcript. */
import { render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import en from '../../i18n/en.json'
import { expect, test, vi } from 'vitest'
import type { AgentEvent } from '../../lib/api'
import { ensurePierreHighlightsLoaded } from '../../lib/syntax/pierre-loader'
import { servePierreWasm } from '../../test/pierre'
import { ChatTranscript } from './ChatTranscript'
import { buildTranscript, type Item } from './transcript'
import { TooltipProvider } from '../../components/ui/tooltip'

/** Renders with the app's tooltip provider around it. */
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: TooltipProvider })

vi.mock('../../lib/api', () => ({
  attachmentsRead: vi.fn(async () => new Uint8Array([1, 2, 3]).buffer)
}))

/** How many times each reply text went through the Markdown parser. */
const parsed: string[] = []
vi.mock('react-markdown', () => ({
  default: ({ children }: { children: string }) => {
    parsed.push(children)
    return children
  }
}))

/** Transcript items for these text replies, each in its own turn. */
const items = (...texts: string[]) =>
  buildTranscript(
    texts.flatMap((text, i): { event: AgentEvent; at: number }[] => [
      { event: { type: 'text_delta', text }, at: i },
      {
        event: {
          type: 'turn_end',
          cost_usd: null,
          is_error: false,
          duration_ms: null,
          context_tokens: null,
          context_window: null
        },
        at: i
      }
    ])
  )

test('streaming into the last reply does not re-parse earlier replies', () => {
  const { rerender } = render(
    <ChatTranscript items={items('first', 'sec')} client="claude" onAnswer={() => {}} />
  )
  rerender(<ChatTranscript items={items('first', 'second')} client="claude" onAnswer={() => {}} />)
  expect(parsed.filter((t) => t === 'first')).toHaveLength(1)
})

test('a user message shows its attachments; synced ones say where they are', () => {
  const user: AgentEvent = {
    type: 'user_message',
    text: 'look',
    attachments: [
      { name: 'notes.md', mime: 'text/markdown', path: '/data/attachments/s1/notes.md' },
      { name: 'shot.png', mime: 'image/png' }
    ]
  }
  render(
    <ChatTranscript
      items={buildTranscript([{ event: user, at: 1 }])}
      client="claude"
      onAnswer={() => {}}
    />
  )
  expect(screen.getByText('notes.md')).toBeInTheDocument()
  expect(screen.getByText('shot.png')).toBeInTheDocument()
  expect(screen.getByText(en.chat.attach.elsewhere)).toBeInTheDocument()
})

test('clicking a sent image opens it larger', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:img')
  URL.revokeObjectURL = vi.fn()
  const user: AgentEvent = {
    type: 'user_message',
    text: 'look',
    attachments: [{ name: 'shot.png', mime: 'image/png', path: '/data/attachments/s1/shot.png' }]
  }
  render(
    <ChatTranscript
      items={buildTranscript([{ event: user, at: 1 }])}
      client="claude"
      onAnswer={() => {}}
    />
  )
  await userEvent.click(await screen.findByRole('button', { name: en.chat.attach.open }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByRole('img', { name: 'shot.png' })).toBeInTheDocument()
})

test('a jump scrolls to the item holding that event and marks it', () => {
  const scrolled: string[] = []
  Element.prototype.scrollIntoView = function () {
    scrolled.push(this.textContent ?? '')
  }
  const events: AgentEvent[] = [
    { type: 'user_message', text: 'first question', attachments: [] },
    { type: 'text_delta', text: 'first answer' },
    {
      type: 'turn_end',
      cost_usd: null,
      is_error: false,
      duration_ms: null,
      context_tokens: null,
      context_window: null
    },
    { type: 'user_message', text: 'second question', attachments: [] },
    { type: 'text_delta', text: 'second answer, part one. ' },
    { type: 'text_delta', text: 'Part two.' }
  ]
  const onJumped = vi.fn()
  render(
    <ChatTranscript
      items={buildTranscript(events.map((event, at) => ({ event, at })))}
      client="claude"
      onAnswer={() => {}}
      jumpTo={5}
      onJumped={onJumped}
    />
  )
  // Event 5 was merged into the reply that starts at event 4.
  expect(scrolled.at(-1)).toContain('second answer, part one.')
  expect(onJumped).toHaveBeenCalled()
  expect(screen.getByText(/second answer, part one/).closest('[data-jumped]')).not.toBeNull()
})

test('a jump waits until the history holding that event has loaded', () => {
  const onJumped = vi.fn()
  render(
    <ChatTranscript items={[]} client="claude" onAnswer={() => {}} jumpTo={3} onJumped={onJumped} />
  )
  expect(onJumped).not.toHaveBeenCalled()
})

/** A finished turn that used a tool and answered. */
const workedTurn = () =>
  buildTranscript(
    (
      [
        { type: 'user_message', text: 'question', attachments: [] },
        { type: 'tool_call', id: 't1', name: 'Read', input: { file_path: '/p/a.rs' } },
        { type: 'tool_result', id: 't1', output: 'fn a()', is_error: false },
        { type: 'text_delta', text: 'answer' },
        {
          type: 'turn_end',
          cost_usd: null,
          is_error: false,
          duration_ms: 134000,
          context_tokens: null,
          context_window: null
        }
      ] as AgentEvent[]
    ).map((event, at) => ({ event, at }))
  )

test('fold is closed when the turn ended and opens on click', async () => {
  render(<ChatTranscript items={workedTurn()} client="claude" onAnswer={() => {}} />)
  const fold = screen.getByRole('button', { name: /Worked for 2m 14s/ })
  expect(fold).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('Read a.rs')).toBeNull()
  await userEvent.click(fold)
  expect(fold).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByText('Read a.rs')).toBeInTheDocument()
})

test("an edit's diff in the open fold is drawn by the diff view, with its counts", async () => {
  servePierreWasm()
  await ensurePierreHighlightsLoaded()
  const items = buildTranscript(
    (
      [
        { type: 'user_message', text: 'question', attachments: [] },
        { type: 'diff', path: 'src/a.ts', unified: '@@ -1 +1 @@\n-let b = 2\n+let b = 3\n' },
        { type: 'text_delta', text: 'answer' },
        {
          type: 'turn_end',
          cost_usd: null,
          is_error: false,
          duration_ms: 1000,
          context_tokens: null,
          context_window: null
        }
      ] as AgentEvent[]
    ).map((event, at) => ({ event, at }))
  )
  render(<ChatTranscript items={items} client="claude" onAnswer={() => {}} />)
  await userEvent.click(screen.getByRole('button', { name: /Worked for/ }))
  expect(screen.getByText('+1 −1')).toBeInTheDocument()
  await waitFor(() => {
    const root = document.querySelector('diffs-container')?.shadowRoot
    expect(root?.querySelectorAll('[data-line]')).toHaveLength(2)
  })
})

test('answer has no bubble, user message has one', () => {
  render(<ChatTranscript items={workedTurn()} client="claude" onAnswer={() => {}} />)
  expect(screen.getByText('question').closest('.bg-bubble')).not.toBeNull()
  expect(screen.getByText('answer').closest('.bg-bubble')).toBeNull()
})

test('the changed-files card sums the turn and opens the diff', async () => {
  const onOpenDiff = vi.fn()
  const events: AgentEvent[] = [
    { type: 'diff', path: 'a.rs', unified: '@@ -1 +1,2 @@\n+a\n+b\n-c' },
    { type: 'text_delta', text: 'done' },
    {
      type: 'turn_end',
      cost_usd: null,
      is_error: false,
      duration_ms: null,
      context_tokens: null,
      context_window: null
    }
  ]
  render(
    <ChatTranscript
      items={buildTranscript(events.map((event, at) => ({ event, at })))}
      client="claude"
      onAnswer={() => {}}
      onOpenDiff={onOpenDiff}
    />
  )
  expect(screen.getByText('Changed 1 file')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: /View changes/ }))
  expect(onOpenDiff).toHaveBeenCalled()
})

test('on a wide window the messages sit in a centred column', () => {
  const { container } = render(
    <ChatTranscript items={items('hello')} client="claude" onAnswer={() => {}} />
  )
  const entry = container.querySelector('[data-key]')
  expect(entry).toHaveClass('mx-auto', 'w-full', 'max-w-(--chat-content-max-width)')
})

test("a side chat's answer has Send to main chat, which hands over its text", async () => {
  const onSendText = vi.fn()
  render(
    <ChatTranscript
      items={items('An answer')}
      client="claude"
      onAnswer={() => {}}
      onSendText={onSendText}
    />
  )
  await userEvent.click(screen.getByRole('button', { name: en.sidechat.sendToMain }))
  expect(onSendText).toHaveBeenCalledWith('An answer')
})

test("an ordinary chat's answers have no Send to main chat", () => {
  render(<ChatTranscript items={items('An answer')} client="claude" onAnswer={() => {}} />)
  expect(screen.queryByRole('button', { name: /main chat/ })).not.toBeInTheDocument()
})

test('while a reply runs, its changed-files card waits and Thinking shows after a send', () => {
  const ev = (event: AgentEvent, at: number) => ({ event, at })
  const done = buildTranscript([
    ev({ type: 'user_message', text: 'go', attachments: [] } as AgentEvent, 0),
    ev({ type: 'diff', path: 'a.rs', unified: '@@ -1 +1 @@\n+a\n-b' }, 1),
    ev(
      {
        type: 'turn_end',
        cost_usd: null,
        is_error: false,
        duration_ms: null,
        context_tokens: null,
        context_window: null
      },
      2
    )
  ])
  const { rerender } = render(
    <ChatTranscript items={done} client="claude" onAnswer={() => {}} running />
  )
  expect(screen.queryByText('Changed 1 file')).toBeNull()
  rerender(<ChatTranscript items={done} client="claude" onAnswer={() => {}} running={false} />)
  expect(screen.getByText('Changed 1 file')).toBeInTheDocument()
  const sent = buildTranscript([
    ev({ type: 'user_message', text: 'go', attachments: [] } as AgentEvent, 0)
  ])
  rerender(<ChatTranscript items={sent} client="claude" onAnswer={() => {}} running />)
  expect(screen.getByText(en.chat.thinking)).toBeInTheDocument()
})

test('a message sent in view rises; a loaded history does not', () => {
  const ev = (text: string, at: number) => ({
    event: { type: 'user_message', text, attachments: [] } as AgentEvent,
    at
  })
  const { rerender } = render(<ChatTranscript items={[]} client="claude" onAnswer={() => {}} />)
  const history = buildTranscript([ev('one', 0), ev('two', 1)])
  rerender(<ChatTranscript items={history} client="claude" onAnswer={() => {}} />)
  expect(screen.getByText('two').parentElement).not.toHaveClass('animate-rise')
  const sent = buildTranscript([ev('one', 0), ev('two', 1), ev('three', 2)])
  rerender(<ChatTranscript items={sent} client="claude" onAnswer={() => {}} />)
  expect(screen.getByText('three').parentElement).toHaveClass('animate-rise')
})

/** happy-dom has no layout: every element reports these sizes while `fn` runs. */
function withLayout(fn: () => void) {
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight')
  const client = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
  const offset = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 100_000
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 600
  })
  // Each row 120 px tall, as the windowed list measures it.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 120
  })
  try {
    fn()
  } finally {
    Object.defineProperty(
      HTMLElement.prototype,
      'scrollHeight',
      height ?? { configurable: true, value: 0 }
    )
    Object.defineProperty(
      HTMLElement.prototype,
      'clientHeight',
      client ?? { configurable: true, value: 0 }
    )
    Object.defineProperty(
      HTMLElement.prototype,
      'offsetHeight',
      offset ?? { configurable: true, value: 0 }
    )
  }
}

/** 5,000 messages: alternating questions and answers. */
const longChat = (n = 5000) =>
  buildTranscript(
    Array.from({ length: n }, (_, i): AgentEvent =>
      i % 2 === 0
        ? { type: 'user_message', text: `question ${i}`, attachments: [] }
        : { type: 'text_delta', text: `answer ${i}` }
    ).map((event, at) => ({ event, at }))
  )

test('a 5,000-message transcript keeps only a window of rows in the DOM', () => {
  withLayout(() => {
    const { container } = render(
      <ChatTranscript items={longChat()} client="claude" onAnswer={() => {}} />
    )
    const rows = container.querySelectorAll('[data-key]').length
    expect(rows).toBeGreaterThan(0)
    expect(rows).toBeLessThan(100)
  })
})

test('streaming into a long transcript keeps it at the bottom', () => {
  withLayout(() => {
    const first = longChat()
    const { container, rerender } = render(
      <ChatTranscript items={first} client="claude" onAnswer={() => {}} running />
    )
    const box = container.querySelector('.overflow-y-auto') as HTMLElement
    box.scrollTop = 0
    rerender(<ChatTranscript items={longChat(5001)} client="claude" onAnswer={() => {}} running />)
    expect(box.scrollTop).toBe(100_000)
  })
})

test('a jump to a message far above the window mounts and marks it', () => {
  withLayout(() => {
    Element.prototype.scrollIntoView = () => {}
    render(
      <ChatTranscript
        items={longChat()}
        client="claude"
        onAnswer={() => {}}
        jumpTo={10}
        onJumped={() => {}}
      />
    )
    expect(screen.getByText('question 10').closest('[data-jumped]')).not.toBeNull()
  })
})

test('each finished turn’s last answer offers Fork, given its key', async () => {
  const onFork = vi.fn()
  const list = items('first', 'second')
  const { rerender } = render(
    <ChatTranscript items={list} client="claude" onAnswer={() => {}} onFork={onFork} />
  )
  const forks = screen.getAllByRole('button', { name: en.chat.fork })
  expect(forks).toHaveLength(2)
  await userEvent.click(forks[0])
  expect(onFork).toHaveBeenCalledExactlyOnceWith(list.find((i) => i.kind === 'text')?.key)
  // The answer being written can't be forked from yet.
  rerender(
    <ChatTranscript items={list} client="claude" onAnswer={() => {}} onFork={onFork} running />
  )
  expect(screen.getAllByRole('button', { name: en.chat.fork })).toHaveLength(1)
})

test('a message the agent may not have read can be sent again', async () => {
  const onSendAgain = vi.fn()
  const item: Item = { kind: 'user', key: '0', text: 'Use this', attachments: [], unread: true }
  render(
    <ChatTranscript items={[item]} client="codex" onAnswer={() => {}} onSendAgain={onSendAgain} />
  )
  expect(screen.getByText(/Maybe not read before Stop/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Send again' }))
  expect(onSendAgain).toHaveBeenCalledWith(item)
})

test('the last reply that failed has Try again beside it, which sends its message again', async () => {
  const onTryAgain = vi.fn()
  const turn = {
    kind: 'turn',
    costUsd: null,
    durationMs: 1000,
    fiveHourPct: null,
    folded: false
  } as const
  const asked: Item = { kind: 'user', key: '2', text: 'Fix it', attachments: [] }
  const items: Item[] = [
    { kind: 'user', key: '0', text: 'Before', attachments: [] },
    { ...turn, key: '1', isError: true },
    asked,
    { ...turn, key: '3', isError: true }
  ]
  const { rerender } = render(
    <ChatTranscript items={items} client="codex" onAnswer={() => {}} onTryAgain={onTryAgain} />
  )
  // Only the last one: an older failure is behind the user.
  await userEvent.click(screen.getByRole('button', { name: en.chat.tryAgain }))
  expect(onTryAgain).toHaveBeenCalledExactlyOnceWith(asked)
  rerender(
    <ChatTranscript
      items={items}
      client="codex"
      onAnswer={() => {}}
      onTryAgain={onTryAgain}
      running
    />
  )
  expect(screen.queryByRole('button', { name: en.chat.tryAgain })).toBeNull()
})
