/**
 * The messages the phone has not handed over yet. Each is kept until the computer says it has it,
 * and goes with the same id every time, so a lost answer never sends it twice.
 */
import { Refused, type Asker } from './ask'
import type { Keep } from './keep'

/** A message on its way to `chat`; `photos` are base64 JPEGs. `error` is why it was refused. */
export type Outgoing = {
  rid: string
  chat: string
  text: string
  photos: string[]
  at: number
  error?: string
}

/** Base64 characters in one piece of a photo: sealed, it stays under the relay's 256 KiB. */
const PIECE = 160_000
const NAME = 'out:'

/** The box: `onChange` gets the whole list, the oldest first, whenever it changes. */
export function outbox(
  { ask, cancel }: Asker,
  keep: Keep | null,
  onChange: (out: Outgoing[]) => void
) {
  let list: Outgoing[] = []
  let sending = false
  const show = (next: Outgoing[]) => {
    list = next
    onChange(next)
  }

  /** Hands over the oldest one, then the next. */
  const pump = async () => {
    const next = list.find((o) => !o.error)
    if (sending || !next) {
      return
    }
    sending = true
    try {
      const photos = next.photos.map((data) => ({ key: crypto.randomUUID(), data }))
      for (const { key, data } of photos) {
        const of = Math.ceil(data.length / PIECE)
        for (let n = 0; n < of; n++) {
          await ask('photo', { key, n, of, data: data.slice(n * PIECE, (n + 1) * PIECE) })
        }
      }
      const { chat: id, text, rid } = next
      // Else it was taken back while its photos went.
      if (list.includes(next)) {
        await ask('send', { id, text, photos: photos.map((p) => p.key) }, rid)
        await forget(rid)
      }
    } catch (e) {
      const error = e instanceof Refused ? e.code : 'failed'
      show(list.map((o) => (o.rid === next.rid ? { ...o, error } : o)))
    } finally {
      sending = false
    }
    void pump()
  }

  /** Takes one out. */
  const forget = async (rid: string) => {
    show(list.filter((o) => o.rid !== rid))
    await keep?.drop(NAME + rid).catch(() => {})
  }

  void (async () => {
    const names = ((await keep?.names().catch(() => [])) ?? []).filter((n) => n.startsWith(NAME))
    const kept = await Promise.all(names.map((n) => keep!.get<Outgoing>(n)))
    show(
      [
        ...kept.filter((o): o is Outgoing => o !== null && !list.some((x) => x.rid === o.rid)),
        ...list
      ].sort((a, b) => a.at - b.at)
    )
    void pump()
  })()

  return {
    /** Sends `text`, now or when the computer is there. */
    async write(chat: string, text: string, photos: string[]) {
      const o = { rid: crypto.randomUUID(), chat, text, photos, at: Date.now() }
      show([...list, o])
      // Not kept (a private window) still sends while the page is open.
      await keep?.put(NAME + o.rid, o).catch(() => {})
      void pump()
    },
    /** Takes message `rid` back. */
    async cancel(rid: string) {
      await forget(rid)
      cancel(rid)
    }
  }
}
