/** The prompt that sends review comments back to the agent. */
import type { TFunction } from 'i18next'
import type { ReviewComment } from './comments'

/** The code of every line `c` is on. */
export const codeOf = (c: ReviewComment): string[] => c.lines ?? [c.code]

/** A comment's code: one line as it reads, several without the indent they share. */
function code(c: ReviewComment): string {
  const lines = codeOf(c)
  if (lines.length === 1) {
    return `\`${c.code.trim()}\``
  }
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.search(/\S/)))
  return lines.map((l) => l.slice(indent)).join('\n  ')
}

/** One prompt with every comment: where, the lines' code, and what to do. */
export function commentsPrompt(comments: ReviewComment[], t: TFunction): string {
  const items = comments.map((c) => {
    const lines = c.from === undefined ? c.line : `${c.from}-${c.line}`
    const place =
      c.gone || c.side === 'old' ? t('review.promptGone', { path: c.path }) : `${c.path}:${lines}`
    return `- ${place}\n  ${code(c)}\n  ${c.text.trim()}`
  })
  return `${t('review.promptIntro')}\n\n${items.join('\n\n')}`
}
