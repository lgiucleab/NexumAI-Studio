/**
 * The phone app: which screen is open. Pairing help when there is no key, then the list of chats,
 * one chat, or a new one; from a tablet's width the list stays beside them. Everything goes through
 * a `Connector`, so tests drive it with a fake desktop.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { askAlerts as askBrowser } from './alerts'
import { ChatScreen } from './ChatScreen'
import { useComputer } from './computer'
import type { Keep } from './keep'
import type { Connector } from './link'
import { ListScreen } from './ListScreen'
import { NewChatScreen } from './NewChatScreen'
import { Unpaired, Waiting } from './Pairing'

/** How long an error toast stays. */
const TOAST_MS = 5000
/** From here the list and the chat fit side by side. */
const WIDE = '(min-width: 768px)'

/** Whether there is room for both. */
const useWide = () =>
  useSyncExternalStore(
    (onChange) => {
      const wide = window.matchMedia(WIDE)
      wide.addEventListener('change', onChange)
      return () => wide.removeEventListener('change', onChange)
    },
    () => window.matchMedia(WIDE).matches
  )

/**
 * The app; `connect` is null when the phone has no pairing key. `number` is on the computer too,
 * and `onPair` takes a pasted pairing link. `keep` is what stays on the phone.
 */
export function App({
  connect,
  keep = null,
  number,
  onPair,
  chat = null,
  askAlerts = askBrowser
}: {
  connect: Connector | null
  keep?: Keep | null
  number?: string
  onPair?: (link: string) => Promise<boolean>
  /** The chat to open first: the one of an alert that was tapped. */
  chat?: string | null
  askAlerts?: typeof askBrowser
}) {
  const { t } = useTranslation()
  const pc = useComputer(connect, keep, chat)
  const { error, setError, show, openId } = pc
  const [creating, setCreating] = useState(false)
  const wide = useWide()

  useEffect(() => {
    if (!error) {
      return
    }
    const timer = setTimeout(() => setError(null), TOAST_MS)
    return () => clearTimeout(timer)
  }, [error, setError])

  /** Opens chat `id`, wherever the app is. */
  const open = (id: string | null) => {
    setCreating(false)
    show(id)
  }

  // An alert tapped while the page is open.
  const openRef = useRef(open)
  openRef.current = open
  useEffect(() => {
    const onTap = (e: MessageEvent<{ chat?: string }>) =>
      e.data.chat && openRef.current(e.data.chat)
    navigator.serviceWorker?.addEventListener('message', onTap)
    return () => navigator.serviceWorker?.removeEventListener('message', onTap)
  }, [])

  if (pc.state === 'unpaired') {
    return <Unpaired onPair={onPair} />
  }
  if (pc.waits) {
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
    pc.setPushKey(null)
    const texts = {
      ask: t('mobile.waiting'),
      done: t('mobile.finished'),
      failed: t('mobile.ended')
    }
    pc.send({ type: 'push', ...target, texts })
  }

  const { pushKey } = pc
  const list = (
    <ListScreen
      state={pc.state}
      computer={pc.computer}
      at={pc.at}
      sessions={pc.sessions}
      openId={wide && !creating ? openId : null}
      onOpen={open}
      onNew={pc.computer === null ? undefined : () => setCreating(true)}
      onAlerts={pushKey ? () => void alerts(pushKey) : undefined}
    />
  )
  const main = creating ? (
    <NewChatScreen
      state={pc.state}
      computer={pc.computer}
      ask={pc.ask}
      onBack={() => setCreating(false)}
      onError={setError}
      onStarted={(id) => {
        pc.send({ type: 'sessions' })
        open(id)
      }}
    />
  ) : openId ? (
    <ChatScreen key={openId} id={openId} pc={pc} onBack={wide ? undefined : () => show(null)} />
  ) : null

  return (
    <main className="flex h-full">
      {(wide || !main) && (
        <div className="flex min-w-0 flex-1 flex-col md:max-w-[320px] md:border-r md:border-border">
          {list}
        </div>
      )}
      {(wide || main) && (
        <div className="flex min-w-0 flex-1 flex-col">
          {main ?? <p className="m-auto text-faint">{t('mobile.pick')}</p>}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="fixed inset-x-3 bottom-24 z-[70] mx-auto max-w-[560px] rounded-xl border border-warn-line bg-warn-bg px-3 py-2 text-warn-text"
        >
          {t([`errors.${error}`, `mobile.${error}`, 'mobile.failed'])}
        </div>
      )}
    </main>
  )
}
