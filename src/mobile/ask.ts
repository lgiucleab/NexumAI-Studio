/**
 * Questions to the computer, each with an id: a new chat, the changed files, a commit. One that
 * has no answer when the connection comes back is asked again; the computer knows the id and does
 * nothing twice (`src-tauri/src/relay/asks.rs`).
 */

/** The computer's answer to question `rid`. */
export type Reply = { type: 'reply'; rid: string; value?: unknown; error?: string }

/** A question the computer refused; `code` names the text to show. */
export class Refused extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

/** Asks for `what`; the answer comes whenever the computer is there. Rejects with `Refused`. */
export type Ask = <T = null>(what: string, args?: object, rid?: string) => Promise<T>

/** What asks, and is told what the link hears. */
export type Asker = {
  ask: Ask
  /** Says whether the computer is there and answers questions. */
  ready(on: boolean): void
  answered(reply: Reply): void
  /** Takes back question `rid`; one that is already with the computer may still be done. */
  cancel(rid: string): void
}

/** Asks through `send`. */
export function asker(send: (msg: object) => void): Asker {
  type Open = { msg: object; sent: boolean; done(v: unknown): void; refused(e: Refused): void }
  const open = new Map<string, Open>()
  let there = false
  const flush = () => {
    for (const q of open.values()) {
      if (there && !q.sent) {
        q.sent = true
        send(q.msg)
      }
    }
  }
  /** Ends question `rid`. */
  const answered = ({ rid, value, error }: Omit<Reply, 'type'>) => {
    const q = open.get(rid)
    open.delete(rid)
    if (error) {
      q?.refused(new Refused(error))
    } else {
      q?.done(value)
    }
  }
  return {
    ask: (what, args, rid = crypto.randomUUID()) =>
      new Promise((done, refused) => {
        const msg = { ...args, type: 'ask', what, rid }
        open.set(rid, { msg, sent: false, done: done as Open['done'], refused })
        flush()
      }),
    ready(on) {
      there = on
      if (!on) {
        // What had no answer yet may not have arrived.
        open.forEach((q) => (q.sent = false))
      }
      flush()
    },
    answered,
    cancel: (rid) => answered({ rid, error: 'cancelled' })
  }
}
