/**
 * Small parts of the transcript's rows: the agent's answer with what can be done with it, and the
 * line under a message that may not have been read before Stop.
 */
import { Copy, GitFork, Reply } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { copyText } from '../../lib/toast'
import { duration } from './format'
import { Markdown } from './Markdown'
import { useSmoothText } from './smoothText'

/** An answer: paced and fading in while it streams, plain once it is history. */
export function Answer({ text, live }: { text: string; live: boolean }) {
  const { shown, paced } = useSmoothText(text, live)
  return <Markdown text={shown} live={paced} />
}

/** What can be done with an answer, under it while the pointer or the focus is on it. */
export function AnswerActions(p: {
  text: string
  /** How long its turn took. */
  ms: number | null
  onReply?: () => void
  onFork?: () => void
  /** The button that reads it aloud. */
  aloud?: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="mt-1 -ml-2 flex gap-1 text-muted-foreground opacity-0 transition-opacity group-focus-within/answer:opacity-100 group-hover/answer:opacity-100 [@media(hover:none)]:opacity-100">
      <Button variant="ghost" size="xs" onClick={() => void copyText(p.text)}>
        <Copy aria-hidden />
        {t('chat.copy')}
      </Button>
      {p.aloud}
      {p.onReply && (
        <Button variant="ghost" size="xs" onClick={p.onReply}>
          <Reply aria-hidden />
          {t('chat.reply.action')}
        </Button>
      )}
      {p.onFork && (
        <Button variant="ghost" size="xs" onClick={p.onFork}>
          <GitFork aria-hidden />
          {t('chat.fork')}
        </Button>
      )}
      {p.ms !== null && (
        <span className="ml-1 self-center text-[12px] tabular-nums">{duration(p.ms)}</span>
      )}
    </div>
  )
}

/** Under a message sent into a stopped turn, when the agent can't say if it read it. */
export function MaybeUnread({ onSendAgain }: { onSendAgain?: () => void }) {
  const { t } = useTranslation()
  return (
    <span className="mt-1 flex gap-2 text-[12px] text-muted-foreground">
      {t('chat.maybeUnread')}
      {onSendAgain && (
        <button type="button" className="text-primary hover:underline" onClick={onSendAgain}>
          {t('chat.sendAgain')}
        </button>
      )}
    </span>
  )
}
