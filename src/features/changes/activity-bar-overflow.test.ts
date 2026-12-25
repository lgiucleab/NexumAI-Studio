// Tests for which right-panel tools the bar names and which go under More.
import { expect, test } from 'vitest'
import { fitTools, MORE_WIDTH } from './activity-bar-overflow'

/** Every tool, each 60 px wide. */
const tools = ['changes', 'files', 'browser', 'terminal', 'agent', 'sidechat', 'tasks'] as const
const wide = () => 60

test('the first three show by name; the shown tool joins them; the rest are under More', () => {
  expect(fitTools(tools, null, 'files', wide)).toEqual({
    visible: ['changes', 'files', 'browser'],
    overflow: ['terminal', 'agent', 'sidechat', 'tasks']
  })
  expect(fitTools(tools, 0, 'tasks', wide).visible).toEqual([
    'changes',
    'files',
    'browser',
    'tasks'
  ])
})

test('on a narrow bar the shown tool stays and the others fill in order beside More', () => {
  expect(fitTools(tools, MORE_WIDTH + 120, 'agent', wide).visible).toEqual(['changes', 'agent'])
  expect(fitTools(tools, MORE_WIDTH + 180, 'menu', wide).visible).toEqual([
    'changes',
    'files',
    'browser'
  ])
})

test('with no room at all one tool still shows', () => {
  expect(fitTools(tools, 10, 'agent', wide).visible).toEqual(['agent'])
  expect(fitTools(tools, 10, 'menu', wide).visible).toEqual(['changes'])
})
