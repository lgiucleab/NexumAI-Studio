/**
 * Which lines of a file agents wrote (Phase 4 §6.4.8). The changes their edit tools made are in
 * the chats already; a line is an agent's while its text is still there, next to a line it had
 * then. A line someone changes stops being one.
 */
import { createContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import type { AgentEdit, GitTarget } from '../../lib/api'
import { DOT, clock } from '../chat/format'
import { useReviewView } from './view'

/** Shorter lines (`}`, `end`) are everywhere: they need every line they had around them. */
const WEAK = 4

/** One line an edit wrote. */
type Written = { line: number; code: string; before: string | null; after: string | null }

/** The lines a unified diff adds, each with its number then and the lines around it. */
export function written(unified: string): Written[] {
  const all: Written[] = []
  let side: { code: string; added: boolean }[] = []
  let first = 1
  const close = () => {
    side.forEach(({ code, added }, i) => {
      if (added) {
        const [before, after] = [side[i - 1]?.code ?? null, side[i + 1]?.code ?? null]
        all.push({ line: first + i, code, before, after })
      }
    })
    side = []
  }
  for (const line of unified.split('\n')) {
    const header = /^@@ -\S+ \+(\d+)/.exec(line)
    if (header) {
      close()
      first = Number(header[1])
    } else if (line.startsWith('+') || line.startsWith(' ')) {
      side.push({ code: line.slice(1).trimEnd(), added: line.startsWith('+') })
    }
  }
  close()
  return all
}

/** The edit that wrote each line (from 1) of a file's text; `edits` are the newest first. */
export function writers(text: string, edits: AgentEdit[]): Map<number, AgentEdit> {
  const lines = text.split('\n').map((l) => l.trimEnd())
  const places = new Map<string, number[]>()
  lines.forEach((code, i) => {
    const at = places.get(code)
    if (at) {
      at.push(i)
    } else {
      places.set(code, [i])
    }
  })
  const found = new Map<number, AgentEdit>()
  for (const edit of edits) {
    for (const w of written(edit.unified)) {
      const known = Number(w.before !== null) + Number(w.after !== null)
      const needed = w.code.trim().length < WEAK ? known : Math.min(known, 1)
      let best: { i: number; near: number } | null = null
      for (const i of places.get(w.code) ?? []) {
        const near =
          Number(w.before !== null && lines[i - 1] === w.before) +
          Number(w.after !== null && lines[i + 1] === w.after)
        const closer = !best || Math.abs(i + 1 - w.line) < Math.abs(best.i + 1 - w.line)
        const better = !best || near > best.near || (near === best.near && closer)
        if (near >= needed && better && !found.has(i + 1)) {
          best = { i, near }
        }
      }
      if (best) {
        found.set(best.i + 1, edit)
      }
    }
  }
  return found
}

/** Who wrote which lines of the shown file, in words: as it is, and as it is staged. */
type AgentLines = { now?: ReadonlyMap<number, string>; kept?: ReadonlyMap<number, string> }

/** Given by the file, read by its hunks. */
export const AgentLinesContext = createContext<AgentLines>({})

/** The lines agents wrote in `path`; read again when `version` (the file's diff) changes. */
export function useAgentLines(
  target: GitTarget,
  path: string,
  version: object,
  texts: { now: string | null; kept: string | null }
): AgentLines {
  const { t, i18n } = useTranslation()
  const on = useReviewView((s) => s.agents)
  const [edits, setEdits] = useState<AgentEdit[]>([])
  const latest = useRef(target)
  latest.current = target
  useEffect(() => {
    let gone = false
    if (on) {
      // Without them the file still shows, only the marks don't.
      void api.reviewEdits(latest.current, path).then(
        (all) => gone || setEdits(all),
        () => undefined
      )
    }
    return () => void (gone = true)
  }, [on, path, version])
  const { now, kept } = texts
  return useMemo(() => {
    const say = (e: AgentEdit) =>
      [t(`clients.${e.client}`), e.title, moment(e.at, i18n.language)].join(DOT)
    const marks = (text: string | null) =>
      on && text !== null && edits.length > 0
        ? new Map([...writers(text, edits)].map(([line, e]) => [line, say(e)]))
        : undefined
    return { now: marks(now), kept: marks(kept) }
  }, [on, edits, now, kept, t, i18n.language])
}

/** A clock time today, a date before. */
function moment(ms: number, language: string): string {
  const today = new Date(ms).toDateString() === new Date().toDateString()
  return today ? clock(ms, language) : new Intl.DateTimeFormat(language).format(ms)
}
