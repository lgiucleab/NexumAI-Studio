/** Tests for the plan card: the plan as Markdown, its three answers, and what is left after one. */
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { TooltipProvider } from '../../components/ui/tooltip'
import { PermissionCard } from './PermissionCard'
import { buildTranscript, type Item, type TimedEvent } from './transcript'

type Permission = Extract<Item, { kind: 'permission' }>
const input = { plan: '# Refresh sooner\n\n1. Edit login.ts', planFilePath: '/p.md' }
const plan = (over: Partial<Permission> = {}): Permission => ({
  kind: 'permission',
  key: '1',
  id: 'r1',
  tool: 'ExitPlanMode',
  input,
  state: 'open',
  automatic: false,
  answers: [],
  at: 0,
  ...over
})

const setup = (item: Permission, withPlan = true) => {
  const onAnswer = vi.fn()
  const onPlan = vi.fn()
  render(
    <TooltipProvider>
      <PermissionCard
        item={item}
        client="claude"
        onAnswer={onAnswer}
        onPlan={withPlan ? onPlan : undefined}
      />
    </TooltipProvider>
  )
  return { onAnswer, onPlan }
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

test('the plan is Markdown, and there is no way to always allow plans', () => {
  const { onPlan } = setup(plan())
  expect(screen.getByRole('heading', { name: 'Refresh sooner' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Always/ })).toBeNull()
  press('Start the work')
  expect(onPlan).toHaveBeenLastCalledWith('r1', { kind: 'start' })
  press('Start and accept edits')
  expect(onPlan).toHaveBeenLastCalledWith('r1', { kind: 'startAcceptingEdits' })
})

test('Keep planning sends what to change', () => {
  const { onPlan } = setup(plan())
  press('Keep planning…')
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Name it hey.txt' } })
  press('Send')
  expect(onPlan).toHaveBeenCalledWith('r1', { kind: 'keepPlanning', message: 'Name it hey.txt' })
})

test('where only yes and no can be sent (the phone), it has those two', () => {
  const { onAnswer } = setup(plan(), false)
  expect(screen.queryByRole('button', { name: 'Start and accept edits' })).toBeNull()
  press('Keep planning')
  expect(onAnswer).toHaveBeenCalledWith('r1', 'deny')
})

test('an approved plan stays in the chat, folded', () => {
  setup(plan({ state: 'allowed' }))
  expect(screen.queryByRole('heading', { name: 'Refresh sooner' })).toBeNull()
  press('Plan approved')
  expect(screen.getByRole('heading', { name: 'Refresh sooner' })).toBeInTheDocument()
})

test('the plan is not a step in the fold too', () => {
  const events = [
    { type: 'tool_call', id: 't0', name: 'Read', input: { file_path: 'a' } },
    { type: 'tool_call', id: 't1', name: 'ExitPlanMode', input },
    { type: 'permission_request', id: 'r1', tool: 'ExitPlanMode', input },
    { type: 'tool_result', id: 't1', output: 'no', is_error: true }
  ].map((event) => ({ event, at: 0 })) as unknown as TimedEvent[]
  const items = buildTranscript(events)
  const fold = items.find((i) => i.kind === 'worked') as Extract<Item, { kind: 'worked' }>
  expect(fold.tools.map((x) => x.name)).toEqual(['Read'])
})
