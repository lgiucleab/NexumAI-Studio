/** What can be asked next with one click: fixed texts, chosen by what the last turn did. */
import { outputText, parseTests } from './output'
import { stepKind } from './steps'
import type { Item } from './transcript'

/** The texts there are (`chat.suggest.*`). */
export type Suggestion = 'review' | 'tests' | 'commit' | 'pr'

/** The suggestions after the last turn; `git`: the folder is a repository. */
export function suggestionsFor(items: Item[], git: boolean): Suggestion[] {
  const turn = items.slice(items.findLastIndex((i) => i.kind === 'user') + 1)
  const end = turn.findLast((i) => i.kind === 'turn')
  if (end?.kind !== 'turn' || end.isError) {
    return []
  }
  const changed = turn.some((i) => i.kind === 'changes')
  const runs = turn
    .flatMap((i) => (i.kind === 'worked' ? i.tools : []))
    .filter((x) => stepKind(x) === 'run')
  const did = (command: RegExp) => runs.some((x) => !x.isError && command.test(x.summary))
  const tested = runs.some((x) => parseTests(outputText(x.output)))
  const opened = did(/\bgh pr create\b/)
  return [
    ...(changed ? (['review'] as const) : []),
    ...(tested ? (['tests'] as const) : []),
    ...(changed && git && !opened && !did(/\bgit commit\b/) ? (['commit'] as const) : []),
    ...(changed && git && !opened ? (['pr'] as const) : [])
  ]
}
