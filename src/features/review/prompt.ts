/** The prompt that sends review comments back to the agent. */
import type { TFunction } from 'i18next'
import type { ReviewComment } from './comments'

/** One prompt with every comment: where, the line's code, and what to do. */
export function commentsPrompt(comments: ReviewComment[], t: TFunction): string {
  const items = comments.map((c) => {
    const place =
      c.gone || c.side === 'old' ? t('review.promptGone', { path: c.path }) : `${c.path}:${c.line}`
    return `- ${place}\n  \`${c.code.trim()}\`\n  ${c.text.trim()}`
  })
  return `${t('review.promptIntro')}\n\n${items.join('\n\n')}`
}
