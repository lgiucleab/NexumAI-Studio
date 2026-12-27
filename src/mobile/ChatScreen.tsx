/** One chat on the phone: what was said, live, with its permission cards, and a box to write in. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpIcon } from '../components/icons'
import { TooltipProvider } from '../components/ui/tooltip'
import { WritingSign } from '../components/WritingSign'
import { ChatTranscript } from '../features/chat/ChatTranscript'
import { buildTranscript, type TimedEvent } from '../features/chat/transcript'
import type { PermissionDecision } from '../lib/api'
import { writingSender } from '../lib/writing'
import type { LinkState, SessionRow } from './link'
import { Connection } from './ListScreen'
import { Header } from './ui'

/** The chat `id`; `session` is missing until the list arrives, `events` until its history does. */
export function ChatScreen(p: {
  id: string
  session?: SessionRow
  events: TimedEvent[] | null
  state: LinkState
  /** Whether the computer's user is writing in it. */
  writing: boolean
  send: (msg: object) => void
  onBack: () => void
}) {
  const { t } = useTranslation()
  const { id, session, send } = p
  const client = session?.client ?? 'claude'
  const place = session && `${session.project} · ${t(`clients.${client}`)}`
  return (
    <>
      <Header
        title={session?.title}
        sub={p.state === 'online' ? place : <Connection state={p.state} />}
        onBack={p.onBack}
      />
      {p.events ? (
        <TooltipProvider>
          <ChatTranscript
            items={buildTranscript(p.events)}
            client={client}
            onAnswer={(requestId: string, decision: PermissionDecision, answers?: string[][]) =>
              send({ type: 'answer', id, requestId, decision, answers })
            }
          />
        </TooltipProvider>
      ) : (
        <p className="flex-1 p-6 text-center text-faint">{t('mobile.loading')}</p>
      )}
      <WritingSign text={p.writing && t('mobile.writing')} />
      <Composer
        disabled={p.state !== 'online'}
        placeholder={t('mobile.message', { client: t(`clients.${client}`) })}
        onWriting={(on) => send({ type: 'typing', id, on })}
        onSend={(text) => send({ type: 'send', id, text })}
      />
    </>
  )
}

/** A one-line growing text box and a send button. */
function Composer(p: {
  disabled: boolean
  placeholder: string
  onSend: (text: string) => void
  /** Told when writing starts, goes on, and ends. */
  onWriting: (on: boolean) => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const onWriting = useRef(p.onWriting)
  onWriting.current = p.onWriting
  const [typed] = useState(() => writingSender((on) => onWriting.current(on)))
  useEffect(() => typed(text), [typed, text])
  const send = () => {
    const v = text.trim()
    if (!v || p.disabled) {
      return
    }
    p.onSend(v)
    setText('')
  }
  return (
    <div className="flex items-end gap-2 border-t border-border px-3 pt-2.5 pb-[max(env(safe-area-inset-bottom),14px)]">
      <textarea
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={p.placeholder}
        aria-label={p.placeholder}
        className="max-h-32 min-h-[38px] flex-1 resize-none rounded-[19px] border border-input bg-transparent px-3.5 py-2 text-[16px] outline-none placeholder:text-faint focus:border-attention"
      />
      <button
        type="button"
        aria-label={t('mobile.send')}
        disabled={p.disabled || !text.trim()}
        onClick={send}
        className="grid h-[38px] w-[38px] flex-none place-items-center rounded-full bg-theme-accent-fill text-theme-accent-foreground disabled:opacity-40"
      >
        <ArrowUpIcon />
      </button>
    </div>
  )
}
