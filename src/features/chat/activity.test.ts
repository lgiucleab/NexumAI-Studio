/** Tests for the work beside a conversation: its checklist, its subagents and its background tasks. */
import { describe, expect, it } from 'vitest'
import type { AgentEvent } from '../../lib/api'
import { activity, agentTranscript } from './activity'

/** Events a second apart. */
const timed = (...events: unknown[]) =>
  events.map((event, i) => ({ event: event as AgentEvent, at: i * 1000 }))
const call = (id: string, name: string, input: unknown) => ({ type: 'tool_call', id, name, input })
const result = (id: string, output: unknown) => ({
  type: 'tool_result',
  id,
  output,
  is_error: false
})
const inside = (parent: string, event: unknown, model: string | null = 'claude-haiku-5-5') => ({
  type: 'subagent',
  parent,
  model,
  event
})
const started = (id: string, tool: string | null, kind: string, title: string) => ({
  type: 'task_started',
  id,
  tool,
  kind,
  title
})
const said = (text: string) => ({ type: 'text_delta', text })
const message = { type: 'user_message', text: 'Go', attachments: [] }

describe('the checklist', () => {
  it('follows whole lists, of Claude and of Codex', () => {
    const todo = call('1', 'TodoWrite', {
      todos: [
        { content: 'Read', status: 'completed' },
        { content: 'Write', status: 'in_progress' }
      ]
    })
    expect(activity(timed(todo)).steps).toEqual([
      { text: 'Read', state: 'done' },
      { text: 'Write', state: 'running' }
    ])
    const plan = call('2', 'update_plan', { plan: [{ step: 'Test', status: 'inProgress' }] })
    expect(activity(timed(todo, plan)).steps).toEqual([{ text: 'Test', state: 'running' }])
  })

  it('follows tasks made and changed one by one', () => {
    const events = timed(
      call('a', 'TaskCreate', { subject: 'Read' }),
      call('b', 'TaskCreate', { subject: 'Write' }),
      result('a', 'Task #1 created successfully: Read'),
      result('b', [{ type: 'text', text: 'Task #2 created successfully: Write' }]),
      call('c', 'TaskUpdate', { taskId: '1', status: 'completed' }),
      call('d', 'TaskUpdate', { taskId: '2', status: 'deleted' })
    )
    expect(activity(events).steps).toEqual([{ text: 'Read', state: 'done' }])
  })

  it('goes with the next message once all is done', () => {
    const list = (status: string) =>
      call('1', 'TodoWrite', { todos: [{ content: 'Read', status }] })
    expect(activity(timed(list('completed'), message)).steps).toEqual([])
    expect(activity(timed(list('pending'), message)).steps).toHaveLength(1)
  })
})

describe('subagents', () => {
  const run = [
    message,
    call('t1', 'Agent', { description: 'Find logins', subagent_type: 'Explore', prompt: 'Find' }),
    started('x', 't1', 'agent', 'Find logins'),
    inside('t1', said('Starting.')),
    inside('t1', call('r', 'Read', { file_path: 'a.ts' })),
    inside('t1', said('Starting.\n\nFound two.'))
  ]

  it('collects what each one did', () => {
    const [agent] = activity(timed(...run)).agents
    expect(agent).toMatchObject({
      id: 't1',
      title: 'Find logins',
      type: 'Explore',
      model: 'claude-haiku-5-5',
      state: 'running',
      from: 2000
    })
    const items = agentTranscript(agent)
    // Its task first; its closing report does not say again what it said on the way.
    expect(items.map((i) => (i.kind === 'text' || i.kind === 'user' ? i.text : i.kind))).toEqual([
      'Find',
      'Starting.',
      'worked',
      'Found two.'
    ])
  })

  it('ends with its task, not with the reply that it runs in the background', () => {
    const going = activity(timed(...run, result('t1', 'Launched')))
    expect(going.agents[0].state).toBe('running')
    const done = activity(timed(...run, { type: 'task_ended', id: 'x', state: 'done' }))
    expect(done.agents[0]).toMatchObject({ state: 'done', to: 6000 })
    expect(agentTranscript(done.agents[0]).some((i) => i.kind === 'worked' && i.running)).toBe(
      false
    )
  })

  it('without task events ends with its result, and with the CLI', () => {
    const old = run.filter((e) => e.type !== 'task_started')
    expect(activity(timed(...old, result('t1', 'Report'))).agents[0].state).toBe('done')
    expect(activity(timed(...old, { type: 'exited', code: 1 })).agents[0].state).toBe('stopped')
  })

  it('goes on when it is written to again', () => {
    const again = activity(
      timed(
        ...run,
        { type: 'task_ended', id: 'x', state: 'done' },
        started('x', 't9', 'agent', 'Find logins'),
        inside('t9', said('More.'))
      )
    )
    expect(again.agents).toHaveLength(1)
    expect(again.agents[0].state).toBe('running')
    expect(agentTranscript(again.agents[0]).at(-1)).toMatchObject({ text: 'Found two.\n\nMore.' })
  })
})

describe('background tasks', () => {
  it('lists the ones still running', () => {
    const events = timed(
      started('1', null, 'shell', 'Dev server'),
      started('2', null, 'monitor', 'CI'),
      { type: 'task_ended', id: '2', state: 'failed' }
    )
    expect(activity(events).tasks).toEqual([
      { id: '1', kind: 'shell', title: 'Dev server', from: 0, agent: null }
    ])
    expect(activity([...events, ...timed({ type: 'exited', code: null })]).tasks).toEqual([])
  })
})
