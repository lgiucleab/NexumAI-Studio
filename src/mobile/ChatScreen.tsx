/**
 * One chat on the phone: what was said, live, with its permission cards, what waits to be sent, and
 * the message box. From here the changed files and the pull request open.
 */
import { useState } from 'react'
import { FileDiffIcon, GitPullRequestIcon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { TooltipProvider } from '../components/ui/tooltip'
import { WritingSign } from '../components/WritingSign'
import { ChatTranscript } from '../features/chat/ChatTranscript'
import { buildTranscript } from '../features/chat/transcript'
import type { PermissionDecision } from '../lib/api'
import { ChangesScreen } from './ChangesScreen'
import { ChatOptions, Composer, type ChatFacts, type Unsent } from './Composer'
import { useAnswer, type useComputer } from './computer'
import { PrScreen } from './PrScreen'
import { Banner, clock, Connection, Header, IconButton, useGone } from './ui'

/** The chat `id` of `pc`; `onBack` is missing where the list stays beside it. */
export function ChatScreen({
  id,
  pc,
  onBack
}: {
  id: string
  pc: ReturnType<typeof useComputer>
  onBack?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState<'chat' | 'changes' | 'pr'>('chat')
  const [draft, setDraft] = useState<Unsent>({ text: '', photos: [] })
  const [options, setOptions] = useState(false)
  // Counts up when something here changed the chat.
  const [turn, setTurn] = useState(0)
  const session = pc.sessions.find((s) => s.id === id)
  const client = session?.client ?? 'claude'
  const busy = session !== undefined && session.state !== 'idle'
  const online = pc.state === 'online'
  const gone = useGone(pc.state)
  const facts = useAnswer<ChatFacts>(
    pc.ask,
    pc.computer === null ? null : 'chat',
    { id },
    `${session?.state} ${turn}`
  )
  const out = pc.out.filter((o) => o.chat === id)
  const place = session && `${session.project} · ${t(`clients.${client}`)}`

  /** Asks for something that changes the chat, then reads it again. */
  const change = async (what: string, args: object = {}) => {
    await pc.ask(what, { id, ...args })
    setTurn((n) => n + 1)
  }

  /** Sends to the agent; one that knows no `ask` gets the text only. */
  const write = (text: string, photos: string[]) => {
    if (pc.computer === null) {
      pc.send({ type: 'send', id, text })
    } else {
      pc.write(id, text, photos)
    }
  }

  if (view === 'changes') {
    return (
      <ChangesScreen
        id={id}
        client={client}
        ask={pc.ask}
        onBack={() => setView('chat')}
        onComments={(text) => {
          write(text, [])
          setView('chat')
        }}
      />
    )
  }
  if (view === 'pr') {
    return <PrScreen id={id} ask={pc.ask} onBack={() => setView('chat')} />
  }
  return (
    <>
      <Header
        title={session?.title}
        sub={online ? place : <Connection state={pc.state} />}
        onBack={onBack}
      >
        {pc.computer !== null && (
          <>
            <IconButton label={t('mobile.changes')} onClick={() => setView('changes')}>
              <FileDiffIcon />
            </IconButton>
            <IconButton label={t('pr.title')} onClick={() => setView('pr')}>
              <GitPullRequestIcon />
            </IconButton>
          </>
        )}
      </Header>
      {gone && pc.chat && (
        <Banner>{t('mobile.chatFrom', { time: clock(pc.chat.at, i18n.language) })}</Banner>
      )}
      {pc.chat ? (
        <TooltipProvider>
          <ChatTranscript
            items={buildTranscript(pc.chat.events)}
            client={client}
            running={busy}
            onOpenDiff={pc.computer === null ? undefined : () => setView('changes')}
            onAnswer={(requestId: string, decision: PermissionDecision, answers?: string[][]) =>
              online
                ? pc.send({ type: 'answer', id, requestId, decision, answers })
                : pc.setError('offline')
            }
          />
        </TooltipProvider>
      ) : (
        <p className="flex-1 p-6 text-center text-faint">
          {t(gone ? 'mobile.notKept' : 'mobile.loading')}
        </p>
      )}
      <Waiting
        out={out}
        queue={facts?.queue ?? []}
        online={online}
        onCancel={pc.unsend}
        onAgain={(o) => {
          pc.unsend(o.rid)
          pc.write(id, o.text, o.photos)
        }}
        onUnqueue={(item) => void change('unqueue', { item })}
      />
      <WritingSign text={pc.writing && t('mobile.writing')} />
      <Composer
        client={client}
        facts={facts}
        open={online || pc.computer !== null}
        busy={busy}
        draft={draft}
        onDraft={setDraft}
        onSend={() => {
          write(draft.text.trim(), draft.photos)
          setDraft({ text: '', photos: [] })
        }}
        onStop={() => void change('stop')}
        onOptions={() => setOptions(true)}
        onWriting={(on) => pc.send({ type: 'typing', id, on })}
        onError={pc.setError}
      />
      {options && facts && (
        <ChatOptions
          client={client}
          facts={facts}
          ask={pc.ask}
          onSet={(set) => void change('set', set)}
          onClose={() => setOptions(false)}
        />
      )}
    </>
  )
}

/** What is still to be said: messages without a connection, and the computer's queue. */
function Waiting(p: {
  out: ReturnType<typeof useComputer>['out']
  queue: ChatFacts['queue']
  online: boolean
  onCancel: (rid: string) => void
  onAgain: (o: ReturnType<typeof useComputer>['out'][number]) => void
  onUnqueue: (item: string) => void
}) {
  const { t } = useTranslation()
  if (p.out.length === 0 && p.queue.length === 0) {
    return null
  }
  return (
    <div className="flex max-h-[35%] flex-none flex-col gap-2 overflow-y-auto px-4 py-2">
      {p.out.map((o) => (
        <div key={o.rid} className="ml-auto max-w-[85%] rounded-2xl bg-default px-3.5 py-2">
          <p className="line-clamp-4 whitespace-pre-wrap">
            {o.text || t('mobile.photos', { count: o.photos.length })}
          </p>
          <p className="flex flex-wrap items-center gap-x-3 text-[12px] text-attention-text">
            {o.error
              ? t([`errors.${o.error}`, 'mobile.failed'])
              : t(p.online ? 'mobile.sending' : 'mobile.unsent')}
            {o.error && (
              <button type="button" className="min-h-9 underline" onClick={() => p.onAgain(o)}>
                {t('mobile.again')}
              </button>
            )}
            {(o.error || !p.online) && (
              <button type="button" className="min-h-9 underline" onClick={() => p.onCancel(o.rid)}>
                {t('common.cancel')}
              </button>
            )}
          </p>
        </div>
      ))}
      {p.queue.length > 0 && <h2 className="text-[12px] text-faint">{t('mobile.queue')}</h2>}
      {p.queue.map((f) => (
        <div
          key={f.id}
          className="flex items-center gap-1 rounded-xl border border-border py-0.5 pr-0.5 pl-3.5"
        >
          <span className="line-clamp-2 min-w-0 flex-1">
            {f.text || t('mobile.photos', { count: f.photos })}
          </span>
          <IconButton
            label={t('mobile.unqueue')}
            disabled={!p.online}
            onClick={() => p.onUnqueue(f.id)}
          >
            <XIcon />
          </IconButton>
        </div>
      ))}
    </div>
  )
}
