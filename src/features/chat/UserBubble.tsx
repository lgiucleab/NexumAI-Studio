/** A message the user sent: its bubble with its attachments under it, and its actions beside it on hover. */
import { Copy, Reply, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import type { AttachmentRef } from '../../lib/api'
import { cn } from '../../lib/cn'
import { copyText } from '../../lib/toast'
import { SentChips } from './Attachments'
import { quoteOf } from './reply'

/** Props: the text and files, a line above (a team agent's sender), and whether it rises in. */
type Props = {
  text: string
  attachments: AttachmentRef[]
  above?: ReactNode
  below?: ReactNode
  rise?: boolean
  /** Asks to take the chat back to this message; absent = it can't be now. */
  onRewind?: () => void
  /** Answers this message; absent = there is no composer to do it in. */
  onReply?: () => void
}

/** One icon button beside the bubble. */
function Action({ label, icon, onClick }: { label: string; icon: ReactNode; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={label} onClick={onClick}>
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

/** The bubble, on the right. */
export function UserBubble({ text, attachments, above, below, rise, onRewind, onReply }: Props) {
  const { t } = useTranslation()
  const quote = quoteOf(text)
  return (
    <div
      className={cn(
        'group/bubble relative flex max-w-[75%] flex-col items-end self-end',
        rise && 'animate-rise'
      )}
    >
      {above}
      <div className="rounded-2xl bg-bubble px-3.5 py-2 text-(length:--chat-font-size) leading-(--chat-line-height) font-(family-name:--chat-font-family) text-chat-foreground whitespace-pre-wrap select-text">
        {quote && (
          <span className="mb-1 line-clamp-2 border-l-2 border-input pl-2 text-[12.5px] leading-snug text-muted-foreground">
            {quote.excerpt}
          </span>
        )}
        {quote ? quote.rest : text}
      </div>
      <SentChips items={attachments} />
      {below}
      <div className="absolute right-full bottom-1 mr-1 flex text-muted-foreground opacity-0 transition-opacity group-focus-within/bubble:opacity-100 group-hover/bubble:opacity-100 [@media(hover:none)]:opacity-100">
        <Action
          label={t('rewind.copy')}
          icon={<Copy />}
          onClick={() => void copyText(quote?.rest || text)}
        />
        {onReply && <Action label={t('chat.reply.action')} icon={<Reply />} onClick={onReply} />}
        {onRewind && <Action label={t('rewind.action')} icon={<Undo2 />} onClick={onRewind} />}
      </div>
    </div>
  )
}
