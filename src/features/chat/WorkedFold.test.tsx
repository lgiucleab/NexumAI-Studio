/** Tests for a reply's steps: where its cost is, and the three ways to show the steps. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import { setChatPrefs } from '../../lib/chat-prefs'
import { ChatTranscript } from './ChatTranscript'
import { buildTranscript, type TimedEvent } from './transcript'

/** A reply that read one file and failed one command. */
const events = [
  { type: 'user_message', text: 'Fix it' },
  { type: 'tool_call', id: 'a', name: 'Read', input: { file_path: 'a.ts' } },
  { type: 'tool_result', id: 'a', output: 'text', is_error: false },
  { type: 'tool_call', id: 'b', name: 'Bash', input: { command: 'make' } },
  { type: 'tool_result', id: 'b', output: 'no rule', is_error: true },
  { type: 'text', text: 'Fixed.' },
  { type: 'turn_end', cost_usd: 0.01, duration_ms: 61000, is_error: false }
].map((event) => ({ event, at: 0 })) as unknown as TimedEvent[]

const setup = () =>
  render(
    <TooltipProvider>
      <ChatTranscript items={buildTranscript(events)} client="claude" onAnswer={() => {}} />
    </TooltipProvider>
  )

beforeEach(() => setChatPrefs({ toolDetail: 'folded' }))

test('the cost is inside the fold, not under the answer', () => {
  setup()
  expect(screen.queryByText('$0.01')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Worked for 1m 1s 2 steps · 1 failed' }))
  expect(screen.getByText('$0.01')).toBeInTheDocument()
  expect(screen.getByText('Read a.ts')).toBeInTheDocument()
})

test('open: the steps show without a click', () => {
  setChatPrefs({ toolDetail: 'open' })
  setup()
  expect(screen.getByText('Read a.ts')).toBeInTheDocument()
})

test('hidden: only what failed shows, and the cost is under the answer', () => {
  setChatPrefs({ toolDetail: 'hidden' })
  setup()
  expect(screen.queryByText(/Worked for/)).toBeNull()
  expect(screen.queryByText('Read a.ts')).toBeNull()
  expect(screen.getByText('Ran make')).toBeInTheDocument()
  expect(screen.getByText('$0.01 · 61 s')).toBeInTheDocument()
})
