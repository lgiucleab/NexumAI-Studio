/** Tests for going back and forward through the places jumped between. */
import { beforeEach, expect, test } from 'vitest'
import { initialState, useApp } from '../../stores/app'
import { clearHistory, goHistory, recordJump, useReveal } from './open'

const at = (path: string, line: number) => ({ target: { projectId: 'p1' }, path, line, column: 1 })
const shown = () => {
  const spot = useReveal.getState().at
  return spot && `${spot.path}:${spot.line}`
}

beforeEach(() => {
  clearHistory()
  useApp.setState({ ...initialState, activeProject: 'p1' })
  useReveal.setState({ at: null })
})

test('Back returns to where each jump began; Forward goes there again', () => {
  recordJump(at('a.ts', 5), at('b.ts', 10))
  recordJump(at('b.ts', 20), at('c.ts', 1))
  goHistory(-1)
  expect(shown()).toBe('b.ts:20')
  goHistory(-1)
  expect(shown()).toBe('a.ts:5')
  goHistory(-1)
  expect(shown()).toBe('a.ts:5')
  goHistory(1)
  expect(shown()).toBe('b.ts:20')
  // A new jump from here drops what was ahead.
  recordJump(at('b.ts', 21), at('d.ts', 3))
  goHistory(1)
  expect(shown()).toBe('b.ts:20')
  goHistory(-1)
  expect(shown()).toBe('b.ts:21')
})
