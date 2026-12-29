/**
 * What the phone knows of the computer: its chats, the open one, and what is still to be sent.
 * Live over a `Connector`; without a connection, what `keep` has from the last time.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { TimedEvent } from '../features/chat/transcript'
import { useWriting } from '../lib/writing'
import { asker, Refused, type Ask } from './ask'
import type { Keep } from './keep'
import type { Connector, DeskMsg, Link, LinkState, SessionRow } from './link'
import { outbox, type Outgoing } from './outbox'

/** How many chats stay on the phone. */
const CHATS_MAX = 20
/** How long a chat rests before it is kept again. */
const REST_MS = 1000

/** The list as it is kept: `computer` is the computer's name, null for one that knows no `ask`. */
type KeptList = { sessions: SessionRow[]; computer: string | null; at: number }
/** A chat as it is kept. */
export type KeptChat = { events: TimedEvent[]; at: number }

/** The computer behind `connect` (null: not paired), with chat `first` open. */
export function useComputer(connect: Connector | null, keep: Keep | null, first: string | null) {
  const [state, setState] = useState<LinkState>(connect ? 'connecting' : 'unpaired')
  // Whether the computer has still to allow this phone.
  const [waits, setWaits] = useState(false)
  const [list, setList] = useState<KeptList>({ sessions: [], computer: null, at: 0 })
  const [openId, setOpenId] = useState(first)
  // The open chat; null until its history arrives.
  const [chat, setChat] = useState<KeptChat | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The key to ask for alerts with, until the computer knows where they go.
  const [pushKey, setPushKey] = useState<string | null>(null)
  const [out, setOut] = useState<Outgoing[]>([])
  const [writing, sayWriting] = useWriting()
  const link = useRef<Link | null>(null)
  const open = useRef(first)
  const asks = useRef<Ask | null>(null)
  const box = useRef<ReturnType<typeof outbox> | null>(null)

  /** Shows what is kept of chat `id`, unless something newer is there already. */
  const recall = useCallback(
    async (id: string) => {
      const kept = await keep?.get<KeptChat>(`chat:${id}`).catch(() => null)
      if (kept && open.current === id) {
        setChat((now) => now ?? kept)
      }
    },
    [keep]
  )

  useEffect(() => {
    if (!connect) {
      return
    }
    void keep?.get<KeptList>('list').then(
      (kept) => kept && setList((now) => (now.at ? now : kept)),
      () => {}
    )
    if (open.current) {
      void recall(open.current)
    }
    const asking = asker((m) => link.current?.send(m))
    asks.current = asking.ask
    box.current = outbox(asking, keep, setOut)
    const onMessage = (m: DeskMsg) => {
      const at = Date.now()
      if (m.type === 'waiting') {
        setWaits(true)
      } else if (m.type === 'sessions') {
        setWaits(false)
        setList((now) => ({ ...now, sessions: m.sessions, at }))
      } else if (m.type === 'welcome') {
        setPushKey(m.alerts ? null : m.pushKey)
        setList((now) => ({ ...now, computer: m.computer ?? null }))
        asking.ready(m.computer !== undefined)
      } else if (m.type === 'reply') {
        asking.answered(m)
      } else if (m.type === 'history' && m.id === open.current) {
        setChat({ events: m.events.map((event) => ({ event, at: 0 })), at })
      } else if (m.type === 'event' && m.id === open.current) {
        // Before the history arrives, the history will hold this event.
        setChat((c) => c && { events: [...c.events, { event: m.event, at }], at })
      } else if (m.type === 'typing' && m.id === open.current) {
        sayWriting(m.on)
      } else if (m.type === 'error') {
        setError(m.code)
      }
    }
    const l = connect({
      onMessage,
      onState: (s) => {
        setState(s)
        if (s !== 'online') {
          asking.ready(false)
        }
        if (s === 'unpaired') {
          void keep?.wipe().catch(() => {})
          open.current = null
          setOpenId(null)
          setChat(null)
          setList({ sessions: [], computer: null, at: 0 })
        }
        if (s === 'online') {
          l.send({ type: 'sessions' })
          // Reconnected inside a chat: reload it, events may have been missed.
          if (open.current) {
            l.send({ type: 'history', id: open.current })
          }
        }
      }
    })
    link.current = l
    return () => l.close()
  }, [connect, keep, recall, sayWriting])

  // Only what the computer said is kept again, not what came from here.
  const live = state === 'online'
  useEffect(() => {
    if (live && list.at) {
      void keep?.put('list', list).catch(() => {})
    }
  }, [keep, live, list])
  useEffect(() => {
    if (!keep || !live || !openId || !chat) {
      return
    }
    const timer = setTimeout(() => void keepChat(keep, openId, chat).catch(() => {}), REST_MS)
    return () => clearTimeout(timer)
  }, [keep, live, openId, chat])

  /** Opens chat `id` (or none, for null). */
  const show = useCallback(
    (id: string | null) => {
      open.current = id
      setOpenId(id)
      setChat(null)
      sayWriting(false)
      if (id) {
        void recall(id)
        link.current?.send({ type: 'history', id })
      }
    },
    [recall, sayWriting]
  )

  /** Asks the computer; what it refuses is shown, and the answer is then undefined. */
  const ask = useCallback(async <T>(what: string, args?: object): Promise<T | undefined> => {
    try {
      return await asks.current?.<T>(what, args)
    } catch (e) {
      setError(e instanceof Refused ? e.code : 'failed')
      return undefined
    }
  }, [])

  return {
    state,
    waits,
    ...list,
    openId,
    chat,
    error,
    setError,
    pushKey,
    setPushKey,
    out,
    writing,
    show,
    ask,
    send: useCallback((m: object) => link.current?.send(m), []),
    write: useCallback(
      (id: string, text: string, photos: string[]) => void box.current?.write(id, text, photos),
      []
    ),
    unsend: useCallback((rid: string) => void box.current?.cancel(rid), [])
  }
}

/** Keeps chat `id`, and forgets the one opened longest ago when there are too many. */
export async function keepChat(keep: Keep, id: string, chat: KeptChat) {
  await keep.put(`chat:${id}`, chat)
  const opened = [id, ...((await keep.get<string[]>('opened')) ?? []).filter((x) => x !== id)]
  await Promise.all(opened.slice(CHATS_MAX).map((old) => keep.drop(`chat:${old}`)))
  await keep.put('opened', opened.slice(0, CHATS_MAX))
}

/** Asks `what` when `args` change or `again` does; undefined until it is answered. */
export function useAnswer<T>(
  ask: <A>(what: string, args?: object) => Promise<A | undefined>,
  what: string | null,
  args: object,
  again: unknown = 0
): T | undefined {
  const [answer, setAnswer] = useState<{ key: string; value: T | undefined }>()
  const key = JSON.stringify([what, args])
  useEffect(() => {
    let gone = false
    const [asked, given] = JSON.parse(key) as [string | null, object]
    if (asked) {
      void ask<T>(asked, given).then((value) => !gone && setAnswer({ key, value }))
    }
    return () => {
      gone = true
    }
  }, [ask, key, again])
  return answer?.key === key ? answer.value : undefined
}

/** What screens ask with. */
export type AskComputer = ReturnType<typeof useComputer>['ask']
