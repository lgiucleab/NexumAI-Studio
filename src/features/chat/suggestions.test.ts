/** Tests for the free suggestions above the composer. */
import { expect, test } from 'vitest'
import type { AgentEvent } from '../../lib/api'
import { suggestionsFor } from './suggestions'
import { buildTranscript } from './transcript'

const user = { type: 'user_message', text: 'go', attachments: [] } as unknown as AgentEvent
const end = { type: 'turn_end', is_error: false } as unknown as AgentEvent
const diff: AgentEvent = { type: 'diff', path: '/p/a.ts', unified: '@@ -1 +1 @@\n-a\n+b' }
const ran = (command: string, output = 'ok'): AgentEvent[] => [
  { type: 'tool_call', id: command, name: 'Bash', input: { command } },
  { type: 'tool_result', id: command, output, is_error: false }
]
const TESTS = ' Test Files  1 passed (1)\n      Tests  3 passed (3)'
const of = (events: AgentEvent[], git = true) =>
  suggestionsFor(buildTranscript(events.map((event, at) => ({ event, at }))), git)

test('they follow from what the last turn did', () => {
  expect(of([user, diff, ...ran('bun test', TESTS), end])).toEqual([
    'review',
    'tests',
    'commit',
    'pr'
  ])
  expect(of([user, diff, end], false)).toEqual(['review'])
  expect(of([user, diff, ...ran('git commit -m x'), end])).toEqual(['review', 'pr'])
  expect(of([user, diff, ...ran('git commit -m x && gh pr create'), end])).toEqual(['review'])
})

test('none for a turn that changed nothing, failed, or is over with a new message', () => {
  expect(of([user, end])).toEqual([])
  expect(of([user, diff, { ...end, is_error: true } as AgentEvent])).toEqual([])
  expect(of([user, diff, end, user])).toEqual([])
  expect(of([])).toEqual([])
})
