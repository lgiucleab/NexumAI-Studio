/**
 * The work beside a conversation, read from its events: the agent's checklist, its subagents
 * (each with a transcript of its own) and what runs in the background.
 */
import type { AgentEvent } from '../../lib/api'
import type { BackgroundEnd, BackgroundKind } from '../../lib/bindings'
import { buildTranscript, planOf, type Item, type TimedEvent } from './transcript'

/** One step of the agent's checklist. */
export type Step = { text: string; state: 'pending' | 'running' | 'done' }

/** One subagent and everything it did. */
export type Subagent = {
  /** The tool call that started it, or its thread. */
  id: string
  title: string
  /** What it is, such as "Explore"; "" when unknown. */
  type: string
  model: string | null
  /** What it was asked to do. */
  prompt: string
  state: 'running' | BackgroundEnd
  from: number
  to: number | null
  events: TimedEvent[]
}

/** One thing still running; `agent` is its subagent's id. */
export type Task = {
  id: string
  kind: BackgroundKind
  title: string
  from: number
  agent: string | null
}

/** Everything beside one conversation. */
export type Activity = {
  steps: Step[]
  /** The checklist each plan was worked through with, by the plan's request. */
  plans: Record<string, Step[]>
  agents: Subagent[]
  tasks: Task[]
}

/** An object's fields, or none for anything else. */
function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** `value` when it is text, else "". */
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A step's state, in the words of every CLI. */
function stepState(status: unknown): Step['state'] {
  if (status === 'completed') {
    return 'done'
  }
  return status === 'in_progress' || status === 'inProgress' ? 'running' : 'pending'
}

/** The whole checklist a tool call carries; null when it carries none. */
function wholeList(name: string, input: unknown): Step[] | null {
  const { todos, plan } = fields(input)
  const list = name === 'TodoWrite' ? todos : name === 'update_plan' ? plan : null
  return Array.isArray(list)
    ? list.map(fields).map((s) => ({
        text: text(s.content) || text(s.step),
        state: stepState(s.status)
      }))
    : null
}

/** Reads the work beside a conversation in one pass over its events. */
export function activity(events: TimedEvent[]): Activity {
  // Steps by the CLI's own task number (or their place in a whole list), in order.
  let steps = new Map<string, Step>()
  // `TaskCreate` calls whose number is not known yet.
  const creating = new Map<string, string>()
  const plans: Record<string, Step[]> = {}
  // The plan being worked on.
  let plan: string | null = null
  const calls = new Map<string, Record<string, unknown>>()
  const agents: Subagent[] = []
  // A subagent by the call or thread that started it, and by its task (which survives a resume).
  const byId = new Map<string, Subagent>()
  const byTask = new Map<string, Subagent>()
  const tasks = new Map<string, Task>()

  /** The subagent `id` started, made when first heard of. */
  const agentOf = (id: string, at: number): Subagent => {
    let agent = byId.get(id)
    if (!agent) {
      const input = calls.get(id) ?? {}
      agent = {
        id,
        title: text(input.description),
        type: text(input.subagent_type),
        model: text(input.model) || null,
        prompt: text(input.prompt),
        state: 'running',
        from: at,
        to: null,
        events: []
      }
      byId.set(id, agent)
      agents.push(agent)
    }
    return agent
  }
  const end = (agent: Subagent, state: BackgroundEnd, at: number) => {
    if (agent.state === 'running') {
      agent.state = state
      agent.to = at
    }
  }
  /** Notes tool calls that make or change a step, or describe a subagent to come. */
  const onCall = (id: string, name: string, input: unknown) => {
    const list = wholeList(name, input)
    const i = fields(input)
    if (list) {
      steps = new Map(list.map((s, n) => [String(n + 1), s]))
    } else if (name === 'TaskCreate') {
      creating.set(id, text(i.subject))
    } else if (name === 'TaskUpdate') {
      const key = String(i.taskId)
      const step = steps.get(key)
      if (i.status === 'deleted') {
        steps.delete(key)
      } else if (step) {
        steps.set(key, {
          text: text(i.subject) || step.text,
          state: i.status === undefined ? step.state : stepState(i.status)
        })
      }
    } else if (name === 'Agent' || name === 'Task') {
      calls.set(id, i)
    }
  }
  const tracked = (agent: Subagent) => [...byTask.values()].includes(agent)

  /** Keeps the checklist as it stands with its plan, which outlives it. */
  const keep = () => {
    if (plan && steps.size) {
      plans[plan] = [...steps.values()]
    }
  }

  for (const { event: e, at } of events) {
    switch (e.type) {
      case 'permission_request':
        if (planOf(e.tool, e.input) !== null) {
          plan = e.id
        }
        break
      case 'tool_call':
        onCall(e.id, e.name, e.input)
        if (['TodoWrite', 'update_plan', 'TaskUpdate'].includes(e.name)) {
          keep()
        }
        break
      case 'tool_result': {
        const subject = creating.get(e.id)
        if (subject !== undefined) {
          creating.delete(e.id)
          const number = /#(\w+)/.exec(JSON.stringify(e.output))?.[1]
          if (number && !e.is_error) {
            steps.set(number, { text: subject, state: 'pending' })
            keep()
          }
        }
        const agent = byId.get(e.id)
        // One with a task of its own may only have been sent to the background.
        if (agent && !tracked(agent)) {
          end(agent, e.is_error ? 'failed' : 'done', at)
        }
        break
      }
      case 'subagent': {
        const agent = agentOf(e.parent, at)
        agent.model = e.model ?? agent.model
        const inner = innerEvent(agent, e.event, e.model !== null)
        if (inner) {
          agent.events.push({ event: inner, at })
        }
        // It may start subagents of its own.
        if (e.event.type === 'tool_call' && (e.event.name === 'Agent' || e.event.name === 'Task')) {
          calls.set(e.event.id, fields(e.event.input))
        }
        break
      }
      case 'task_started': {
        let agent: Subagent | null = null
        if (e.kind === 'agent') {
          agent = byTask.get(e.id) ?? agentOf(e.tool ?? e.id, at)
          byTask.set(e.id, agent)
          byId.set(e.tool ?? e.id, agent)
          agent.title ||= e.title
          agent.state = 'running'
          agent.to = null
        }
        tasks.set(e.id, {
          id: e.id,
          kind: e.kind,
          title: e.title,
          from: at,
          agent: agent?.id ?? null
        })
        break
      }
      case 'task_ended': {
        tasks.delete(e.id)
        const agent = byTask.get(e.id)
        if (agent) {
          end(agent, e.state, at)
        }
        break
      }
      case 'user_message':
        if ([...steps.values()].every((s) => s.state === 'done')) {
          steps.clear()
          plan = null
        }
        break
      case 'exited':
      case 'cli_view':
        // Nothing outlives the CLI that started it.
        tasks.clear()
        agents.forEach((a) => end(a, 'stopped', at))
        break
      default:
        break
    }
  }
  return { steps: [...steps.values()], plans, agents, tasks: [...tasks.values()] }
}

/**
 * A subagent's event as its transcript takes it; null when it says nothing new. `whole`: its
 * texts are messages, not pieces of one, and the last repeats what was said on the way.
 */
function innerEvent(agent: Subagent, event: AgentEvent, whole: boolean): AgentEvent | null {
  if (event.type !== 'text_delta' || !whole) {
    return event
  }
  const said = agent.events
    .flatMap((e) => (e.event.type === 'text_delta' ? [e.event.text.trim()] : []))
    .join('\n\n')
  const fresh = said && event.text.startsWith(said) ? event.text.slice(said.length) : event.text
  if (!fresh.trim()) {
    return null
  }
  const follows = agent.events.at(-1)?.event.type === 'text_delta'
  return { type: 'text_delta', text: (follows ? '\n\n' : '') + fresh.trim() }
}

/** A subagent's own transcript: what it was asked, then what it did. */
export function agentTranscript(agent: Subagent): Item[] {
  const asked: AgentEvent = { type: 'user_message', text: agent.prompt, attachments: [] }
  const ended: AgentEvent = { type: 'exited', code: null }
  return buildTranscript([
    ...(agent.prompt ? [{ event: asked, at: agent.from }] : []),
    ...agent.events,
    ...(agent.to === null ? [] : [{ event: ended, at: agent.to }])
  ])
}
