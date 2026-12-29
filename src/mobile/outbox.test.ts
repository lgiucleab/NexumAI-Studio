/** Tests for what the phone writes without a connection: kept sealed, sent in order, done once. */
import { expect, test, vi } from 'vitest'
import { asker, type Asker } from './ask'
import { openKeep, sealedKeep, type Raw } from './keep'
import { outbox, type Outgoing } from './outbox'
import { Relay } from './relay'

/** A store that is a plain map, and what is in it. */
function raw() {
  const all = new Map<string, string>()
  const store: Raw = {
    get: async (k) => all.get(k),
    set: async (k, v) => void all.set(k, v),
    delete: async (k) => void all.delete(k),
    clear: async () => all.clear(),
    keys: async () => [...all.keys()]
  }
  return { all, store }
}

const KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8'
const relay = async (key = KEY) => (await Relay.fromKey(key))!

/** A computer that does each question once and answers a repeat with the same answer. */
function computer() {
  const done = new Map<string, object>()
  const texts: string[] = []
  const got: { rid: string; what: string }[] = []
  let answers = true
  const ask: Asker = asker((m) => {
    const q = m as { rid: string; what: string; text?: string }
    got.push(q)
    if (!done.has(q.rid)) {
      if (q.what === 'send') {
        texts.push(q.text!)
      }
      done.set(q.rid, { type: 'reply', rid: q.rid, value: null })
    }
    if (answers) {
      queueMicrotask(() => ask.answered(done.get(q.rid) as never))
    }
  })
  return { ask, texts, got, answer: (on: boolean) => (answers = on) }
}

/** The list the box showed last. */
function shown() {
  let now: Outgoing[] = []
  return { set: (out: Outgoing[]) => (now = out), get: () => now }
}

test('a message written offline is sent once, also when the first answer was lost', async () => {
  const pc = computer()
  const list = shown()
  const box = outbox(pc.ask, sealedKeep(await relay(), raw().store), list.set)
  await box.write('a', 'first', [])
  await box.write('a', 'second', [])
  expect(pc.texts).toEqual([])
  expect(list.get().map((o) => o.text)).toEqual(['first', 'second'])
  // Connected, but the answer never arrives; then connected again.
  pc.answer(false)
  pc.ask.ready(true)
  await vi.waitFor(() => expect(pc.texts).toEqual(['first']))
  pc.ask.ready(false)
  pc.answer(true)
  pc.ask.ready(true)
  await vi.waitFor(() => expect(list.get()).toEqual([]))
  expect(pc.texts).toEqual(['first', 'second'])
})

test('what is unsent is still there when the page opens again, and can be taken back', async () => {
  const { all, store } = raw()
  const keep = sealedKeep(await relay(), store)
  const box = outbox(computer().ask, keep, () => {})
  await box.write('a', 'my secret plan', [])
  await box.write('a', 'not this', [])
  await box.write('a', 'nor this', [])
  expect([...all.values()].join()).not.toContain('secret')
  const pc = computer()
  const list = shown()
  const again = outbox(pc.ask, keep, list.set)
  await vi.waitFor(() => expect(list.get()).toHaveLength(3))
  await again.cancel(list.get()[1].rid)
  await again.cancel(list.get()[1].rid)
  pc.ask.ready(true)
  await vi.waitFor(() => expect(pc.texts).toEqual(['my secret plan']))
  await vi.waitFor(() => expect(all.size).toBe(0))
})

test('photos go before their message, in pieces', async () => {
  const pc = computer()
  const box = outbox(pc.ask, sealedKeep(await relay(), raw().store), () => {})
  pc.ask.ready(true)
  await box.write('a', 'see', ['x'.repeat(200_000)])
  await vi.waitFor(() => expect(pc.texts).toEqual(['see']))
  expect(pc.got.map((q) => q.what)).toEqual(['photo', 'photo', 'send'])
})

test('a refused message stays with its reason, and the next one goes', async () => {
  const list = shown()
  const ask = asker((m) => {
    const { rid, text } = m as { rid: string; text: string }
    const answer = text === 'bad' ? { error: 'session.in_cli_view' } : { value: null }
    queueMicrotask(() => ask.answered({ type: 'reply', rid, ...answer }))
  })
  const box = outbox(ask, sealedKeep(await relay(), raw().store), list.set)
  ask.ready(true)
  await box.write('a', 'bad', [])
  await box.write('a', 'good', [])
  await vi.waitFor(() => expect(list.get()).toHaveLength(1))
  expect(list.get()[0]).toMatchObject({ text: 'bad', error: 'session.in_cli_view' })
})

test('another pairing starts with an empty store', async () => {
  const { all, store } = raw()
  const first = await openKeep(await relay(), store)
  await first.put('list', [1])
  expect(await (await openKeep(await relay(), store)).get('list')).toEqual([1])
  const other = await openKeep(await relay(KEY.replace('AAEC', 'BBEC')), store)
  expect(await other.get('list')).toBeNull()
  expect(all.size).toBe(0)
})

test('the first one can be taken back too', async () => {
  const pc = computer()
  const list = shown()
  const box = outbox(pc.ask, null, list.set)
  await box.write('a', 'no', [])
  await box.write('a', 'yes', [])
  await box.cancel(list.get()[0].rid)
  pc.ask.ready(true)
  await vi.waitFor(() => expect(list.get()).toEqual([]))
  expect(pc.texts).toEqual(['yes'])
})
