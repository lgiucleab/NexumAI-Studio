/** A message the user sent: its bubble, with its attachments under it. */
import type { ReactNode } from 'react'
import type { AttachmentRef } from '../../lib/api'
import { cn } from '../../lib/cn'
import { SentChips } from './Attachments'

/** Props: the text and files, a line above (a team agent's sender), and whether it rises in. */
type Props = { text: string; attachments: AttachmentRef[]; above?: ReactNode; rise?: boolean }

/** The bubble, on the right. */
export function UserBubble({ text, attachments, above, rise }: Props) {
  return (
    <div className={cn('flex max-w-[75%] flex-col items-end self-end', rise && 'animate-rise')}>
      {above}
      <div className="rounded-2xl bg-bubble px-3.5 py-2 text-(length:--chat-font-size) leading-(--chat-line-height) font-(family-name:--chat-font-family) text-chat-foreground whitespace-pre-wrap select-text">
        {text}
      </div>
      <SentChips items={attachments} />
    </div>
  )
}
