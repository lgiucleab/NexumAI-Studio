// Tests for which right-panel tools fit in the activity bar and which go under More.
import { expect, test } from 'vitest'
import { fitTools } from './activity-bar-overflow'

const tools = ['changes', 'browser', 'files', 'terminal', 'agent', 'sidechat', 'tasks'] as const

test('every tool shows while all fit; an unknown width shows them all', () => {
  expect(fitTools(tools, 7 * 36 + 8, 'changes', 8)).toEqual({ visible: [...tools], overflow: [] })
  expect(fitTools(tools, null, 'changes', 8)).toEqual({ visible: [...tools], overflow: [] })
})

test('the rest fill in order beside More; the shown tool always stays', () => {
  // 8 padding + 32 More + 36 shown leaves 104: two more 36 px buttons.
  expect(fitTools(tools, 180, 'tasks', 8)).toEqual({
    visible: ['changes', 'browser', 'tasks'],
    overflow: ['files', 'terminal', 'agent', 'sidechat']
  })
  expect(fitTools(tools, 180, 'changes', 8).visible).toEqual(['changes', 'browser', 'files'])
})

test('with no room at all the shown tool still shows', () => {
  expect(fitTools(tools, 10, 'agent', 8).visible).toEqual(['agent'])
  expect(fitTools(tools, 10, 'menu', 8).visible).toEqual(['changes'])
})
