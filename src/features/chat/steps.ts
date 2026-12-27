/** The steps of a turn: what kind each tool is, which go together, and the web pages it opened. */
import type { Item, Thought, ToolEntry } from './transcript'
import { outputText } from './output'

/** What a tool does; each has its own words and icon. */
export type StepKind =
  | 'read'
  | 'edit'
  | 'write'
  | 'run'
  | 'search'
  | 'web'
  | 'page'
  | 'agent'
  | 'other'

const KINDS: Record<string, StepKind> = {
  read: 'read',
  notebookread: 'read',
  edit: 'edit',
  multiedit: 'edit',
  notebookedit: 'edit',
  write: 'write',
  bash: 'run',
  grep: 'search',
  glob: 'search',
  ls: 'search',
  webfetch: 'page',
  websearch: 'web',
  task: 'agent',
  agent: 'agent'
}

/** What `tool` does, by its name, or by the command it was given. */
export function stepKind(tool: ToolEntry): StepKind {
  const command = (tool.input as { command?: unknown } | null)?.command
  return KINDS[tool.name.toLowerCase()] ?? (typeof command === 'string' ? 'run' : 'other')
}

/** Tools that only keep the agent's checklist, which has its own place above the composer. */
const LISTS = ['todowrite', 'taskcreate', 'taskupdate', 'tasklist', 'taskget', 'update_plan']

/** Whether `tool` is a step to show. */
export const isStep = (tool: ToolEntry) => tool.isError || !LISTS.includes(tool.name.toLowerCase())

/** One line of a turn; `look`: several files read or searched in a row. */
export type StepItem =
  | { kind: 'thought'; thought: Thought }
  | { kind: 'tool'; tool: ToolEntry }
  | { kind: 'look'; tools: ToolEntry[] }

/** Whether `tool` only looks through the project, and did not fail. */
const looks = (tool: ToolEntry) => !tool.isError && ['read', 'search'].includes(stepKind(tool))

/** A turn's thoughts and tools in order, those that look through the project together. */
export function groupSteps({
  tools,
  thoughts = []
}: Pick<Extract<Item, { kind: 'worked' }>, 'tools' | 'thoughts'>): StepItem[] {
  const steps: StepItem[] = []
  for (let n = 0; n <= tools.length; n++) {
    steps.push(
      ...thoughts
        .filter((x) => x.after === n)
        .map((thought): StepItem => ({ kind: 'thought', thought }))
    )
    const tool = tools[n]
    const last = steps.at(-1)
    if (!tool) {
      break
    }
    if (!isStep(tool)) {
      continue
    }
    if (looks(tool) && last?.kind === 'look') {
      last.tools.push(tool)
    } else if (looks(tool) && last?.kind === 'tool' && looks(last.tool)) {
      steps[steps.length - 1] = { kind: 'look', tools: [last.tool, tool] }
    } else {
      steps.push({ kind: 'tool', tool })
    }
  }
  return steps
}

/** A web page; `title` is "" when nothing said it. */
export type Page = { title: string; url: string }

/** The pages a web search found, read from its output. */
export function webPages(output: string): Page[] {
  return [...output.matchAll(/\{"title":"(?:[^"\\]|\\.)*","url":"[^"\\]+"/g)].flatMap(([found]) => {
    try {
      return [JSON.parse(`${found}}`) as Page]
    } catch {
      return []
    }
  })
}

/** The pages a turn opened, each once, with the titles its searches gave them. */
export function sourcesOf(tools: ToolEntry[]): Page[] {
  const titles = new Map<string, string>()
  const pages = new Map<string, Page>()
  for (const tool of tools) {
    const kind = stepKind(tool)
    if (kind === 'web') {
      webPages(outputText(tool.output)).forEach((p) => titles.set(p.url, p.title))
    }
    const url = (tool.input as { url?: unknown } | null)?.url
    if (kind === 'page' && !tool.isError && typeof url === 'string') {
      pages.set(url, { url, title: titles.get(url) ?? '' })
    }
  }
  return [...pages.values()]
}
