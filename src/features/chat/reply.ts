/**
 * Replying to one message of a chat (Phase 4 §6.2.7): the quote a reply sends to the agent, and
 * how the chat reads that quote back out of a sent message.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** The message a reply answers: the agent's name, or null for the user's own, and its text. */
export type ReplyTarget = { agent: string | null; text: string }

/** Enough to tell which message is meant without sending all of it again. */
const EXCERPT_MAX = 500
const AGENT_HEAD = /^> Replying to the earlier message from (.+):$/
const OWN_HEAD = '> Replying to my earlier message:'

/** The message's own words, without an earlier reply's quote and Markdown markers, up to the cap. */
export function excerptOf(text: string): string {
  const own = (quoteOf(text)?.rest ?? text)
    .split('\n')
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .map((line) => line.replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+)/, ''))
    .join('\n')
    // Emphasis and code marks around words; a lone * or _ stays.
    .replace(/(\*\*|__|`)(\S(?:.*?\S)?)\1/g, '$2')
    .trim()
  const chars = Array.from(own)
  return chars.length <= EXCERPT_MAX
    ? own
    : `${chars
        .slice(0, EXCERPT_MAX - 1)
        .join('')
        .trimEnd()}…`
}

/** What a reply sends: a quote of the message it answers, for the agent, then the user's words. */
export function withQuote(text: string, target: ReplyTarget | null | undefined): string {
  if (!target) {
    return text
  }
  const head = target.agent ? `> Replying to the earlier message from ${target.agent}:` : OWN_HEAD
  const quoted = excerptOf(target.text)
    .split('\n')
    .map((line) => (line.trim() ? `> ${line}` : '>'))
  return [head, ...quoted, '', text].join('\n')
}

/** The quote a sent message starts with, and the user's own words after it; null when it is no reply. */
export function quoteOf(text: string): { excerpt: string; rest: string } | null {
  // Most messages are not replies: skip the split on every row render.
  if (!text.startsWith('> Replying to ')) {
    return null
  }
  const lines = text.split('\n')
  if (!AGENT_HEAD.test(lines[0]) && lines[0] !== OWN_HEAD) {
    return null
  }
  const end = lines.findIndex((line) => !line.startsWith('>'))
  // A heading alone is just text.
  if (end < 2) {
    return null
  }
  return {
    excerpt: lines
      .slice(1, end)
      .map((line) => line.replace(/^>\s?/, ''))
      .join('\n')
      .trim(),
    rest: lines.slice(end).join('\n').replace(/^\n/, '')
  }
}
