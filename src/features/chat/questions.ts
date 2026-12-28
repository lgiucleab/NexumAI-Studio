/** Reads what an agent asks (Claude's AskUserQuestion, and Codex's under the same name). */

/** The tool name of a request that asks the user something (`QUESTION_TOOL` in events.rs). */
const QUESTION_TOOL = 'AskUserQuestion'

/** One question and its numbered answers. */
export type Question = {
  question: string
  multi: boolean
  options: { label: string; description: string }[]
  /** Only one of the options will do: no answer in the user's own words. */
  fixed?: boolean
}

/** The questions of a request; null when it asks for something else, or can't be read. */
export function questionsOf(tool: string, input: unknown): Question[] | null {
  const list = (input as { questions?: unknown } | null)?.questions
  if (tool !== QUESTION_TOOL || !Array.isArray(list) || list.length === 0) {
    return null
  }
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  return list.map((q: Record<string, unknown> | null) => ({
    question: text(q?.question),
    multi: q?.multiSelect === true,
    ...(q?.fixed === true ? { fixed: true } : {}),
    options: (Array.isArray(q?.options) ? q.options : []).map(
      (o: Record<string, unknown> | null) => ({
        label: text(o?.label),
        description: text(o?.description)
      })
    )
  }))
}
