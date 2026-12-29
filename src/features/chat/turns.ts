/** Which rows a chat shows, which answer still comes, and what goes under each finished turn. */
import { sourcesOf, type Page } from './steps'
import type { Item } from './transcript'

type Worked = Extract<Item, { kind: 'worked' }>

/** What shows under a finished turn's last answer: how long it took and the pages it opened. */
export type Ended = { ms: number | null; sources: Page[] }

/** The same, from the turn's fold and its own time. */
const endedOf = (fold: Worked | undefined, ms: number | null): Ended => ({
  ms: fold?.durationMs ?? ms,
  sources: sourcesOf(fold?.tools ?? [])
})

/** Reads the turns of `items`; `last` has each finished turn's last answer, by its key. */
export function turnsOf(items: Item[], running: boolean) {
  let lastUser = -1
  let lastText = -1
  // Each finished turn's last answer: the ones with actions under them.
  const ends = new Map<string, Ended>()
  let fold: Worked | undefined
  let answer: string | undefined
  items.forEach((i, n) => {
    if (i.kind === 'user') {
      lastUser = n
    }
    if (i.kind === 'text') {
      answer = i.key
    } else if (answer && (i.kind === 'user' || i.kind === 'turn')) {
      ends.set(answer, endedOf(fold, i.kind === 'turn' ? i.durationMs : null))
      answer = undefined
    }
    if (i.kind === 'worked') {
      fold = i
    } else if (i.kind === 'user') {
      fold = undefined
    }
    if (running && i.kind === 'text') {
      lastText = n
    }
  })
  const now = running ? items[lastText]?.key : undefined
  if (answer && !running) {
    ends.set(answer, endedOf(fold, null))
  }
  if (now && lastText > lastUser) {
    ends.delete(now)
  }
  return {
    last: ends,
    shown: items.filter((i, n) => !(running && i.kind === 'changes' && n > lastUser)),
    liveKey: lastText > lastUser ? now : undefined
  }
}
