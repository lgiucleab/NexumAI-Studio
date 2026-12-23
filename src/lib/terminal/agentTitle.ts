/**
 * What an agent in a terminal is doing, read from the title its CLI gives the window: a spinner
 * while it works, a hand when it asks, a star at rest.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** Working, waiting for an answer, or at rest. */
export type TitleStatus = 'working' | 'permission' | 'idle'

/** Claude Code at rest. */
const STAR = '✳'
/** Gemini CLI's marks, which open its title. */
const GEMINI: Record<string, TitleStatus> = {
  '✋': 'permission',
  '✦': 'working',
  '⏲': 'working',
  '◇': 'idle'
}
/** The frames of the CLIs' spinners: braille, and Claude Code's quarter circles. */
const SPINNER = /[\u2800-\u28ff\u25d0-\u25d3]/
/** The CLIs that name themselves in the title; a path or a longer word with the name isn't one. */
const NAME =
  /(^|[^\w./\\-])(claude|codex|gemini|opencode|aider|copilot|cursor|droid|amp|grok|qwen|kimi)(?![\w./\\-])/i
/** A state in words. Only as whole words, and an ask only at the end. */
const ASKS = /(^|[^\w./\\-])(action required|permission|waiting)\]?\s*$/i
const WORKS = /(^|[^\w./\\-])(working|thinking|running)(?![\w-])/i

/** What `title` says, or null when it isn't an agent's. */
export function titleStatus(title: string): TitleStatus | null {
  const text = title.trim()
  const mark = GEMINI[[...text][0]]
  if (mark) {
    return mark
  }
  if (text.startsWith(STAR)) {
    return 'idle'
  }
  if (SPINNER.test(text)) {
    return 'working'
  }
  if (!NAME.test(text)) {
    return null
  }
  if (ASKS.test(text)) {
    return 'permission'
  }
  return WORKS.test(text) ? 'working' : 'idle'
}
