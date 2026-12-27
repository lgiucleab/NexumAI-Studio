/**
 * The phone app: what the computer told it, and which screen is open: pairing help when there is
 * no key, the list of chats, or one chat. Everything goes through a `Connector`, so tests drive it
 * with a fake desktop.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TimedEvent } from '../features/chat/transcript'
import { useWriting } from '../lib/writing'
import { askAlerts as askBrowser } from './alerts'
import { ChatScreen } from './ChatScreen'
import { ListScreen } from './ListScreen'
import { Unpaired, Waiting } from './Pairing'
import type { Connector, DeskMsg, Link, LinkState, SessionRow } from './link'

/** How long an error toast stays. */
const TOAST_MS = 5000

/**
 * The app; `connect` is null when the phone has no pairing key. `number` is on the computer too,
 * and `onPair` takes a pasted pairing link.
 */
export function App({
  connect,
  number,
  onPair,
  chat = null,
  askAlerts = askBrowser
}: {
  connect: Connector | null
  number?: string
  onPair?: (link: string) => Promise<boolean>
  /** The chat to open first: the one of an alert that was tapped. */
  chat?: string | null
  askAlerts?: typeof askBrowser
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<LinkState>(connect ? 'connecting' : 'unpaired')
  // Whether the computer has still to allow this phone.
  const [waits, setWaits] = useState(false)
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [openId, setOpenId] = useState(chat)
  // Events of the open session; null until its history arrives.
  const [events, setEvents] = useState<TimedEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The key to ask for alerts with, until the computer knows where they go.
  const [pushKey, setPushKey] = useState<string | null>(null)
  const [writing, sayWriting] = useWriting()
  const link = useRef<Link | null>(null)
  const openRef = useRef(chat)

  useEffect(() => {
    if (!connect) {
      return
    }
    const onMessage = (m: DeskMsg) => {
      if (m.type === 'waiting') {
        setWaits(true)
      } else if (m.type === 'sessions') {
        setWaits(false)
        setSessions(m.sessions)
      } else if (m.type === 'welcome') {
        setPushKey(m.alerts ? null : m.pushKey)
      } else if (m.type === 'history' && m.id === openRef.current) {
        setEvents(m.events.map((event) => ({ event, at: 0 })))
      } else if (m.type === 'event' && m.id === openRef.current)
      // Before the history arrives, the history will hold this event.
      {
        setEvents((es) => (es ? [...es, { event: m.event, at: Date.now() }] : es))
      } else if (m.type === 'typing' && m.id === openRef.current) {
        sayWriting(m.on)
      } else if (m.type === 'error') {
        setError(m.code)
      }
    }
    const l = connect({
      onMessage,
      onState: (s) => {
        setState(s)
        if (s === 'online') {
          l.send({ type: 'sessions' })
          // Reconnected inside a chat: reload it, events may have been missed.
          if (openRef.current) {
            l.send({ type: 'history', id: openRef.current })
          }
        }
      }
    })
    link.current = l
    return () => l.close()
  }, [connect, sayWriting])

  useEffect(() => {
    if (!error) {
      return
    }
    const timer = setTimeout(() => setError(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [error])

  /** Opens session `id` (or the list, for null). */
  const show = (id: string | null) => {
    openRef.current = id
    setOpenId(id)
    setEvents(null)
    sayWriting(false)
    if (id) {
      link.current?.send({ type: 'history', id })
    }
  }

  // An alert tapped while the page is open.
  const showRef = useRef(show)
  showRef.current = show
  useEffect(() => {
    const onTap = (e: MessageEvent<{ chat?: string }>) =>
      e.data.chat && showRef.current(e.data.chat)
    navigator.serviceWorker?.addEventListener('message', onTap)
    return () => navigator.serviceWorker?.removeEventListener('message', onTap)
  }, [])

  if (state === 'unpaired') {
    return <Unpaired onPair={onPair} />
  }
  if (waits) {
    return <Waiting number={number} />
  }

  /** Asks this phone for alerts and tells the computer where they go. */
  const alerts = async (key: string) => {
    const target = await askAlerts(key).catch(() => 'alertsBlocked' as const)
    if (typeof target === 'string') {
      setError(target)
      return
    }
    setError(null)
    setPushKey(null)
    const texts = {
      ask: t('mobile.waiting'),
      done: t('mobile.finished'),
      failed: t('mobile.ended')
    }
    link.current?.send({ type: 'push', ...target, texts })
  }

  return (
    <main className="flex h-full flex-col">
      {openId ? (
        <ChatScreen
          key={openId}
          id={openId}
          session={sessions.find((s) => s.id === openId)}
          events={events}
          state={state}
          writing={writing}
          send={(m) => link.current?.send(m)}
          onBack={() => show(null)}
        />
      ) : (
        <ListScreen
          state={state}
          sessions={sessions}
          onOpen={show}
          onAlerts={pushKey ? () => void alerts(pushKey) : undefined}
        />
      )}
      {error && (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-24 rounded-xl border border-warn-line bg-warn-bg px-3 py-2 text-warn-text"
        >
          {t([`errors.${error}`, `mobile.${error}`, 'mobile.failed'])}
        </div>
      )}
    </main>
  )
}
