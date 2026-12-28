/**
 * What the phone keeps for when there is no connection: the list, the last chats, unsent messages.
 * In IndexedDB, every value sealed with a key that comes from the pairing key, so removing the
 * pairing makes it unreadable, and it is deleted then too.
 */
import type { Relay } from './relay'

/** A place for named texts. */
export type Raw = {
  get(name: string): Promise<string | undefined>
  set(name: string, value: string): Promise<void>
  delete(name: string): Promise<void>
  clear(): Promise<void>
  keys(): Promise<string[]>
}

/** The same for any values, sealed. */
export type Keep = {
  /** The value; null when there is none, or it was sealed for another pairing. */
  get<T>(name: string): Promise<T | null>
  put(name: string, value: unknown): Promise<void>
  drop(name: string): Promise<void>
  names(): Promise<string[]>
  wipe(): Promise<void>
}

/** Seals what goes into `raw` for `relay`'s pairing. */
export function sealedKeep(relay: Relay, raw: Raw): Keep {
  return {
    async get<T>(name: string) {
      const sealed = await raw.get(name)
      return sealed ? ((await relay.unlock(name, sealed)) as T | null) : null
    },
    put: async (name, value) => raw.set(name, await relay.lock(name, value)),
    drop: (name) => raw.delete(name),
    names: () => raw.keys(),
    wipe: () => raw.clear()
  }
}

/** Waits for an IndexedDB request. */
const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, bad) => {
    r.onsuccess = () => ok(r.result)
    r.onerror = () => bad(r.error)
  })

/** The browser's store. */
export async function browserRaw(): Promise<Raw> {
  const opening = indexedDB.open('nexum', 1)
  opening.onupgradeneeded = () => opening.result.createObjectStore('kept')
  const db = await done(opening)
  const store = (mode: IDBTransactionMode) => db.transaction('kept', mode).objectStore('kept')
  return {
    get: (name) => done(store('readonly').get(name)),
    set: async (name, value) => void (await done(store('readwrite').put(value, name))),
    delete: (name) => done(store('readwrite').delete(name)),
    clear: () => done(store('readwrite').clear()),
    keys: async () => (await done(store('readonly').getAllKeys())).map(String)
  }
}

/** The store of `relay`'s pairing; what another pairing left is deleted. */
export async function openKeep(relay: Relay, raw: Raw): Promise<Keep> {
  const keep = sealedKeep(relay, raw)
  const names = await raw.keys()
  // One pairing sealed all of it, so one value tells.
  if (names.length && (await keep.get(names[0])) === null) {
    await raw.clear()
  }
  return keep
}
