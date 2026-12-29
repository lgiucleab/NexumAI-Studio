/** The permission modes a policy leaves, as the backend decides them (`policy.rs`). */
import { afterEach, expect, test } from 'vitest'
import { limitMode, modeAllowed, usePolicy } from './policy'

afterEach(() => usePolicy.setState({ modes: [] }))

test('without a limit every mode is the user’s', () => {
  expect(limitMode('claude', 'acceptEdits')).toBe('acceptEdits')
  expect(modeAllowed('gemini', 'yolo')).toBe(true)
})

test('a forbidden mode becomes the least strict one left; a CLI not known keeps its default', () => {
  usePolicy.setState({
    modes: [
      { client: 'claude', modes: ['plan', null] },
      { client: 'codex', modes: ['read-only'] }
    ]
  })
  expect(limitMode('claude', 'acceptEdits')).toBeNull()
  expect(limitMode('claude', 'plan')).toBe('plan')
  expect(limitMode('codex', null)).toBe('read-only')
  expect(limitMode('gemini', 'yolo')).toBeNull()
  expect(modeAllowed('claude', 'acceptEdits')).toBe(false)
})
