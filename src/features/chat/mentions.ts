/**
 * Helpers for the composer's `@` file picker, `#` menu (chats and pull requests) and `/` command menu: which token
 * the caret is in, how the list is filtered and ordered, and what a pick inserts.
 */

/** A row of the `#` menu. `chat`: the id of a chat; without it, a pull request. */
export type HashRow = { label: string; insert: string; detail: string; chat?: string }

/** The token being typed: `@` (a file), `#` (a chat or pull request) or `/` (a command), its text after the sign, and where it starts. */
export type Token = { kind: '@' | '#' | '/'; query: string; start: number }

/** Most rows the menu shows. */
export const MAX_ROWS = 50

/** The `@`, `#` or `/` token that ends at `caret`, or null when there is none. */
export function activeToken(text: string, caret: number): Token | null {
  const before = text.slice(0, caret)
  // The word the caret is in: everything after the last whitespace.
  const start =
    Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n'), before.lastIndexOf('\t')) + 1
  const word = before.slice(start)
  if (word.startsWith('@')) {
    return { kind: '@', query: word.slice(1), start }
  }
  // `##` is a heading.
  if (/^#[^#]*$/.test(word)) {
    return { kind: '#', query: word.slice(1), start }
  }
  // Commands only make sense as the whole message's first word.
  if (word.startsWith('/') && start === 0) {
    return { kind: '/', query: word.slice(1), start }
  }
  return null
}

/** Whether the letters of `query` appear in `s` in order (case ignored). */
function subsequence(s: string, query: string): boolean {
  let i = 0
  for (const c of s.toLowerCase()) {
    if (c === query[i]) {
      i++
    }
  }
  return i === query.length
}

/** Items matching `query`: matches in the last path part first, then the rest, in list order. */
export function rank(items: string[], query: string): string[] {
  const q = query.toLowerCase()
  const name: string[] = []
  const rest: string[] = []
  for (const item of items) {
    if (subsequence(item.slice(item.lastIndexOf('/') + 1), q)) {
      name.push(item)
    } else if (subsequence(item, q)) {
      rest.push(item)
    }
    if (name.length >= MAX_ROWS) {
      break
    }
  }
  return [...name, ...rest].slice(0, MAX_ROWS)
}

/** Replaces the token (up to `caret`) with the pick and a space; returns the new text and caret. */
export function insertPick(text: string, caret: number, token: Token, pick: string) {
  const value = { '@': mentionValue(pick), '#': pick, '/': `/${pick}` }[token.kind]
  const inserted = `${value} `
  return {
    text: text.slice(0, token.start) + inserted + text.slice(caret),
    caret: token.start + inserted.length
  }
}

/** `text` with a line at the end for each chat it names (`#title`): how its agent reads that chat. */
export function withChats(text: string, rows: readonly HashRow[]): string {
  let left = text
  const lines: string[] = []
  // The longest first: `#Fast search` is not the chat "Fast".
  for (const r of [...rows].sort((a, b) => b.insert.length - a.insert.length)) {
    const at = r.chat ? left.indexOf(r.insert) : -1
    if (at < 0 || /[\p{L}\p{N}]/u.test(left[at + r.insert.length] ?? '')) {
      continue
    }
    left = left.replaceAll(r.insert, '')
    const read = `nexum chat read ${r.chat}`
    // One that came back unsent has its line already.
    if (!text.includes(read)) {
      lines.push(`${r.insert}: ${read}`)
    }
  }
  return lines.length > 0 ? `${text.trimEnd()}\n\n${lines.join('\n')}` : text
}

/** `@path` as Claude reads it: quoted when the path has a space, which would end it. */
export function mentionValue(path: string): string {
  return /\s/.test(path) ? `@"${path}"` : `@${path}`
}

/** Window event the Files tab sends to add a file to one composer. */
export const MENTION_EVENT = 'nexum:mention'

/** What a mention event carries: a file (`@path`), or plain text with files to attach; the composer that takes it sets `received`. */
export type MentionDetail = {
  id: string
  path?: string
  text?: string
  attach?: string[]
  /** Takes `text` and the `attach` files out again, if the box still holds just that text. */
  drop?: boolean
  /** Puts `text` and the files before what the box holds, without taking the focus. */
  first?: boolean
  received?: boolean
}

/** Asks the composer of `id` (a session id, or a draft's project id) to add
 * `@path`; false when no such composer is on screen. */
export function mention(id: string, path: string): boolean {
  const detail: MentionDetail = { id, path }
  window.dispatchEvent(new CustomEvent(MENTION_EVENT, { detail }))
  return !!detail.received
}

/** Adds `text` to the composer of `id` on its own paragraph and focuses it
 * (empty text only focuses it); never sends. `first`: before what the box holds, without the
 * focus. False when no such composer is on screen. */
export function fillComposer(id: string, text: string, attach?: string[], first = false): boolean {
  const detail: MentionDetail = { id, text, attach, first }
  window.dispatchEvent(new CustomEvent(MENTION_EVENT, { detail }))
  return !!detail.received
}

/** `text` without the paragraph `added`; as it is when that was changed since. */
export function without(text: string, added: string): string {
  if (text === added) {
    return ''
  }
  const [before, after] = [`${added}\n\n`, `\n\n${added}`]
  return text.startsWith(before)
    ? text.slice(before.length)
    : text.endsWith(after)
      ? text.slice(0, -after.length)
      : text
}

/** Takes back what `fillComposer` added, unless the user has changed the text since. */
export function dropFromComposer(id: string, text: string, attach: string[]) {
  const detail: MentionDetail = { id, text, attach, drop: true }
  window.dispatchEvent(new CustomEvent(MENTION_EVENT, { detail }))
}
