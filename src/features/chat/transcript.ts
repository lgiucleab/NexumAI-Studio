/**
 * Turns a session's events into the items the chat shows. Live events and
 * stored history both go through `buildTranscript`, so a reopened chat looks
 * exactly like the live one did.
 */
import type { AgentEvent, AttachmentRef, StoredMessage, TeamRole } from '../../lib/api'
import { questionsOf } from './questions'

/** An event with the time Nexum got it (stored createdAt, or Date.now() when live). */
export type TimedEvent = { event: AgentEvent; at: number }

/** One tool use inside a group of tool rows. */
export type ToolEntry = {
  id: string
  name: string
  /** What the tool worked on: a file name or a command; "" when unknown. */
  summary: string
  input: unknown
  output: string | null
  isError: boolean
  /** How long it took, once it is over. */
  ms?: number
}

/** What the agent thought before its next step. */
export type Thought = {
  key: string
  text: string
  /** Null when the time before it is not known. */
  ms: number | null
  /** How many tools the turn had used before it. */
  after: number
  /** Still coming. */
  live: boolean
}

/** One file a turn changed, for the changed-files card. */
export type ChangedFile = {
  path: string
  name: string
  added: number
  removed: number
  /** The turn created it (its first diff starts from an empty file). */
  created: boolean
}

/** Where a permission request stands. */
export type PermissionState = 'open' | 'allowed' | 'always' | 'denied' | 'expired'

/** One entry in the chat. `key` is the index of its first event, stable while streaming. */
export type Item =
  | {
      kind: 'user'
      key: string
      text: string
      attachments: AttachmentRef[]
      /** The team agent it was handed over from. */
      from?: TeamRole
      /** Stop may have come before the agent read it. */
      unread?: boolean
    }
  /** Messages stopped before the agent read them: they wait in the queue again. */
  | { kind: 'putBack'; key: string; count: number }
  | { kind: 'text'; key: string; text: string }
  /** All tool uses of one turn, in one fold; placed where the first one was. */
  | {
      kind: 'worked'
      key: string
      /** The turn's length; null when neither the CLI nor the timestamps tell. */
      durationMs: number | null
      /** The turn has not ended yet. */
      running: boolean
      tools: ToolEntry[]
      thoughts?: Thought[]
      /** The files the turn's tools changed, one diff per edit; `tool`: the one that made it. */
      diffs: { key: string; path: string; unified: string; tool?: string }[]
      /** How the turn ended: its cost shows inside the fold. */
      end?: Extract<Item, { kind: 'turn' }>
      /** The subagents it started, by id (`activity` has the rest). */
      agents?: string[]
    }
  | {
      kind: 'permission'
      key: string
      id: string
      tool: string
      input: unknown
      state: PermissionState
      automatic: boolean
      /** What a question was answered with, one list per question. */
      answers: string[][]
      at: number
    }
  | {
      kind: 'turn'
      key: string
      costUsd: number | null
      durationMs: number | null
      fiveHourPct: number | null
      isError: boolean
      /** The turn has a "Worked for" fold, which already says how long it took. */
      folded: boolean
    }
  /** The page a tool's result came with (an MCP App), after the fold with that tool. */
  | { kind: 'app'; key: string; server: string; file: string }
  /** The files a turn changed, summed from its diffs; right after its answer. */
  | {
      kind: 'changes'
      key: string
      files: number
      added: number
      removed: number
      /** Each changed file once, in first-change order. */
      list: ChangedFile[]
      /** Every diff of the turn, in order: what Undo reverses. */
      diffs: { path: string; unified: string }[]
    }
  | { kind: 'notice'; key: string; text: string }
  | { kind: 'resumed'; key: string; model: string | null }
  /** Opened as a terminal from then to then (null: not closed). `missing`: its talk isn't here. */
  | {
      kind: 'cliView'
      key: string
      from: number
      to: number | null
      missing: { remembered: boolean } | null
    }
  /** The end of what was said in the terminal. */
  | { kind: 'cliBack'; key: string }
  /** Another account went on with the chat; `left`: percent of its limit left. */
  | { kind: 'switched'; key: string; account: string; left: number | null }
  /** The agent forgot what is above. */
  | { kind: 'cleared'; key: string }
  /** The chat went to another project; both by name. */
  | { kind: 'moved'; key: string; from: string; to: string }

/** Stored history in the reducer's input shape. */
export function fromStored(messages: StoredMessage[]): TimedEvent[] {
  return messages.map((m) => ({ event: m.event, at: m.createdAt }))
}

/** The last path segment, for `/` and `\` separators alike. */
function fileName(path: string): string {
  return path.split(/[\\/]/).findLast(Boolean) ?? ''
}

/** The plan (Markdown) a request asks to approve (`PLAN_TOOL` in events.rs); null for any other. */
export function planOf(tool: string, input: unknown): string | null {
  const plan = tool === 'ExitPlanMode' && (input as { plan?: unknown } | null)?.plan
  return typeof plan === 'string' ? plan : null
}

/** The file or folder a tool's input names, as it was sent; "" when none. */
export function pathOf(input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  return [i.file_path, i.filePath, i.notebook_path, i.path].find((x) => typeof x === 'string') ?? ''
}

/** What a tool worked on, read from its input when the input says so. */
export function toolSummary(input: unknown): string {
  if (typeof input !== 'object' || input === null) {
    return ''
  }
  const i = input as Record<string, unknown>
  // What is looked for says more than where.
  const words = i.pattern ?? i.query ?? i.url
  if (typeof words === 'string') {
    return words
  }
  const path = pathOf(input)
  if (path) {
    return fileName(path)
  }
  return [i.command, i.description].find((x) => typeof x === 'string') ?? ''
}

/** Added and removed lines of a unified diff; `+++`/`---` file headers are not counted. */
export function diffCounts(unified: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  // Headers only come before the first hunk; after it, "---" is a removed "--" line.
  let inHunk = false
  for (const line of unified.split('\n')) {
    if (line.startsWith('@@')) {
      inHunk = true
    } else if (!inHunk && (line.startsWith('+++') || line.startsWith('---'))) {
      continue
    } else if (line.startsWith('+')) {
      added++
    } else if (line.startsWith('-')) {
      removed++
    }
  }
  return { added, removed }
}

const DECISION_STATE = { allow: 'allowed', always_allow: 'always', deny: 'denied' } as const

/** Builds the chat items in one pass over the events. */
export function buildTranscript(events: TimedEvent[]): Item[] {
  const items: Item[] = []
  const tools = new Map<string, ToolEntry>()
  const begun = new Map<string, number>()
  const permissions = new Map<string, Extract<Item, { kind: 'permission' }>>()
  let fiveHourPct: number | null = null
  let exited = false
  const last = () => items.at(-1)
  // Subagents already in a fold: by the call that started them and by their task.
  const agents = new Set<string>()

  // The turn being built: where its items start, its fold, its diffs and its event times.
  let turnStart = 0
  let worked: Extract<Item, { kind: 'worked' }> | null = null
  // Sent messages the CLI has not ended a turn for yet: a send during a turn queues.
  let openTurns = 0
  let firstAt: number | null = null
  let lastAt: number | null = null
  // A tool call since the last text: the next text starts a new paragraph item.
  let afterTool = false
  // The thought still coming.
  let thought: Thought | null = null

  /** Ends the current turn: settles its fold and adds its changed-files card. Returns the fold. */
  const endTurn = (durationMs: number | null) => {
    const fold = worked
    if (worked) {
      worked.running = false
      worked.durationMs =
        durationMs ??
        (firstAt !== null && lastAt !== null && lastAt > firstAt ? lastAt - firstAt : null)
    }
    addChanges()
    turnStart = items.length
    worked = null
    firstAt = lastAt = null
    return fold
  }

  /** The current turn's fold, made where the turn's first tool use or diff shows up. */
  const fold = (key: string) => {
    if (!worked) {
      worked = { kind: 'worked', key, durationMs: null, running: true, tools: [], diffs: [] }
      items.push(worked)
    }
    return worked
  }

  /** Notes a subagent in the current turn's fold, unless one of its `ids` is in one already. */
  const addAgent = (key: string, ids: string[]) => {
    if (!ids.some((id) => agents.has(id))) {
      const f = fold(key)
      f.agents = [...(f.agents ?? []), ids[0]]
    }
    ids.forEach((id) => agents.add(id))
  }

  /** Puts the turn's changed-files card right after its last text (or at its end). */
  const addChanges = () => {
    const diffs = worked?.diffs ?? []
    if (!diffs.length) {
      return
    }
    let at = items.length
    for (let i = items.length - 1; i >= turnStart; i--) {
      if (items[i].kind === 'text') {
        at = i + 1
        break
      }
    }
    const byPath = new Map<string, ChangedFile>()
    for (const d of diffs) {
      const c = diffCounts(d.unified)
      const f = byPath.get(d.path)
      if (f) {
        f.added += c.added
        f.removed += c.removed
      } else {
        byPath.set(d.path, {
          path: d.path,
          name: fileName(d.path),
          ...c,
          created: d.unified.startsWith('@@ -0,0 ')
        })
      }
    }
    const list = [...byPath.values()]
    items.splice(at, 0, {
      kind: 'changes',
      key: `${diffs[0].key}-changes`,
      files: list.length,
      added: list.reduce((n, f) => n + f.added, 0),
      removed: list.reduce((n, f) => n + f.removed, 0),
      list,
      diffs: diffs.map(({ path, unified }) => ({ path, unified }))
    })
  }

  events.forEach(({ event: e, at }, index) => {
    const key = String(index)
    // A send closes the previous turn only when the CLI owes no turn end
    // (events before any send, or old history without turn ends).
    if (e.type === 'user_message' && openTurns++ === 0) {
      endTurn(null)
    }
    const before = lastAt
    firstAt ??= at
    lastAt = at
    if (thought && e.type !== 'thinking' && e.type !== 'usage') {
      thought.live = false
      thought = null
    }
    switch (e.type) {
      case 'user_message':
        // The user went on: what was left unread is no question any more.
        items.forEach((i) => i.kind === 'user' && delete i.unread)
        items.push({
          kind: 'user',
          key,
          text: e.text,
          attachments: e.attachments ?? [],
          ...(e.from ? { from: e.from } : {})
        })
        break
      case 'text_delta': {
        if (!e.text) {
          break
        }
        const prev = last()
        if (prev?.kind === 'text' && !afterTool) {
          prev.text += e.text
        } else {
          items.push({ kind: 'text', key, text: e.text })
        }
        afterTool = false
        break
      }
      case 'thinking': {
        if (thought) {
          thought.text += e.text
          thought.ms = (thought.ms ?? 0) + at - (before ?? at)
        } else if (e.text.trim()) {
          const f = fold(key)
          thought = {
            key,
            text: e.text,
            ms: before === null ? null : at - before,
            after: f.tools.length,
            live: true
          }
          f.thoughts = [...(f.thoughts ?? []), thought]
          afterTool = true
        }
        break
      }
      case 'tool_call': {
        const entry: ToolEntry = {
          id: e.id,
          name: e.name,
          summary: toolSummary(e.input),
          input: e.input,
          output: null,
          isError: false
        }
        tools.set(e.id, entry)
        begun.set(e.id, at)
        afterTool = true
        fold(key).tools.push(entry)
        break
      }
      case 'tool_result': {
        const entry = tools.get(e.id)
        if (entry) {
          // Usually text; any other JSON is shown as JSON.
          entry.output =
            typeof e.output === 'string' || e.output === null ? e.output : JSON.stringify(e.output)
          entry.isError = e.is_error
          entry.ms = at - (begun.get(e.id) ?? at)
        }
        break
      }
      case 'mcp_app': {
        // It may come late, in the middle of the answer or after the turn.
        const owner = items.findIndex(
          (i) => i.kind === 'worked' && i.tools.some((x) => x.id === e.id)
        )
        if (owner === -1) {
          break
        }
        let place = owner + 1
        while (items[place]?.kind === 'app') {
          place++
        }
        const app = { server: e.server, file: e.file }
        items.splice(place, 0, { kind: 'app', key: `${items[owner].key}-app-${e.id}`, ...app })
        if (place < turnStart) {
          turnStart++
        }
        break
      }
      case 'subagent':
        addAgent(key, [e.parent])
        break
      case 'task_started':
        if (e.kind === 'agent') {
          addAgent(key, [e.tool ?? e.id, e.id])
        }
        break
      case 'diff': {
        afterTool = true
        const f = fold(key)
        const tool = lastOf(f.tools, (x) => pathOf(x.input) === e.path) ?? f.tools.at(-1)
        f.diffs.push({
          key,
          path: e.path,
          unified: e.unified,
          ...(tool && { tool: tool.id })
        })
        break
      }
      case 'permission_request': {
        // The plan's card says it all: no step for it in the fold.
        if (planOf(e.tool, e.input) !== null && worked) {
          worked.tools = worked.tools.filter((x) => x.name !== e.tool)
        }
        const item = {
          kind: 'permission' as const,
          key,
          id: e.id,
          tool: e.tool,
          input: e.input,
          state: 'open' as PermissionState,
          automatic: false,
          answers: [],
          at
        }
        permissions.set(e.id, item)
        items.push(item)
        break
      }
      case 'permission_answered': {
        const item = permissions.get(e.id)
        if (item) {
          item.state = DECISION_STATE[e.decision]
          item.automatic = e.automatic
          // The phone's page can hear from an older desktop, which sends none.
          item.answers = e.answers ?? []
        }
        break
      }
      case 'usage':
        if (e.five_hour_pct !== null) {
          fiveHourPct = e.five_hour_pct
        }
        break
      case 'turn_end': {
        openTurns = Math.max(0, openTurns - 1)
        const fold = endTurn(e.duration_ms ?? null)
        const end: Extract<Item, { kind: 'turn' }> = {
          kind: 'turn',
          key,
          costUsd: e.cost_usd,
          durationMs: e.duration_ms ?? null,
          fiveHourPct,
          isError: e.is_error,
          folded: fold !== null
        }
        if (fold) {
          fold.end = end
        }
        items.push(end)
        break
      }
      case 'not_read': {
        const left = items.filter((i) => i.kind === 'user').slice(-e.count)
        if (!e.queued) {
          left.forEach((i) => (i.unread = true))
          break
        }
        for (const item of left) {
          const n = items.indexOf(item)
          items.splice(n, 1)
          turnStart -= Number(n < turnStart)
        }
        items.push({ kind: 'putBack', key, count: left.length })
        break
      }
      case 'cleared':
        items.push({ kind: 'cleared', key })
        exited = false
        break
      case 'moved':
        items.push({ kind: 'moved', key, from: e.from, to: e.to })
        exited = false
        break
      case 'account_switched':
        items.push({ kind: 'switched', key, account: e.account, left: e.left })
        // The stopped process is no news: the chat goes on.
        exited = false
        break
      case 'limit':
      case 'error':
        items.push({ kind: 'notice', key, text: e.message })
        break
      case 'exited':
        // The CLI is gone: nobody can answer what it asked anymore.
        for (const p of permissions.values()) {
          if (p.state === 'open') {
            p.state = 'expired'
          }
        }
        endTurn(null)
        openTurns = 0
        exited = true
        break
      case 'turn_started':
        // Nobody sent a message for it: the agent goes on towards its goal.
        openTurns = Math.max(1, openTurns)
        break
      case 'idle':
        // A message that joined the running turn gets no end of its own.
        openTurns = 0
        break
      case 'cli_view':
        // The conversation goes on in the CLI; its turns are not redrawn here.
        for (const p of permissions.values()) {
          if (p.state === 'open') {
            p.state = 'expired'
          }
        }
        endTurn(null)
        openTurns = 0
        // Opening the CLI again with nothing said since adds no second divider.
        if (items.at(-1)?.kind !== 'cliView') {
          items.push({ kind: 'cliView', key, from: at, to: null, missing: null })
        }
        exited = false
        break
      case 'cli_closed': {
        endTurn(null)
        openTurns = 0
        const view = lastOf(items, (i) => i.kind === 'cliView')
        if (view?.kind === 'cliView') {
          view.to = at
          view.missing = e.shown ? view.missing : { remembered: e.remembered }
          if (view !== last()) {
            items.push({ kind: 'cliBack', key })
          }
        }
        break
      }
      case 'session_started':
        if (exited) {
          items.push({ kind: 'resumed', key, model: e.model })
        }
        exited = false
        break
      case 'task_ended':
      case 'unknown':
        break
    }
  })
  // A turn still running: its card shows what it changed so far.
  addChanges()
  return items
}

/**
 * The last element matching `test`. Array.findLast would do, but older macOS
 * Safari (before 15.4) lacks it and Tauri's webview there is that Safari.
 */
function lastOf<T>(list: T[], test: (t: T) => boolean): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    if (test(list[i])) {
      return list[i]
    }
  }
}

/** A Markdown line as plain words: no heading, list, quote or fence signs, no bold, code or link marks. */
function plain(line: string): string {
  return line
    .trim()
    .replace(/^(?:`{3}.*|[-*_]{3,})$/, '')
    .replace(/^(?:#{1,6}|[-*+>])\s+/, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
}

/** The sidebar's status line: a pending permission first, else the last reply's first line. */
export function sessionLine(
  items: Item[]
): { kind: 'needs'; tool: string; asks: boolean } | { kind: 'text'; text: string } | null {
  const open = items.find((i) => i.kind === 'permission' && i.state === 'open')
  if (open?.kind === 'permission') {
    return { kind: 'needs', tool: open.tool, asks: !!questionsOf(open.tool, open.input) }
  }
  const text = lastOf(items, (i) => i.kind === 'text')
  if (text?.kind !== 'text') {
    return null
  }
  const line = text.text.split('\n').map(plain).find(Boolean)
  return line ? { kind: 'text', text: line.slice(0, 80) } : null
}

/** The tokens a chat's context holds, and how many it can. */
export type ContextUse = { used: number; total: number }

/** How full the context window is after the last turn; null when the CLI did not say. */
export function contextUse(events: TimedEvent[]): ContextUse | null {
  const last = lastOf(events, (t) => t.event.type === 'turn_end')?.event
  if (last?.type !== 'turn_end' || !last.context_tokens || !last.context_window) {
    return null
  }
  return { used: last.context_tokens, total: last.context_window }
}
