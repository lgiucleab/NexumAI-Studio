/**
 * The phone's side of the encrypted relay (the desktop's is
 * `src-tauri/src/relay/crypto.rs`; both follow the same rules). The pairing
 * key `K` arrives in the QR link's fragment, which the browser never sends to
 * a server. From it come the channel id (the only thing the server learns)
 * and the AES-256-GCM key for every frame. Frames carry the sender's clock
 * `t`; ones more than 5 minutes off, or already seen, are dropped, so the
 * relay can't replay anything. Uses WebCrypto only.
 */

/** Where the pairing key is kept on the phone. */
export const KEY_STORE = 'nexum.relay'
/** How far a frame's clock may be from ours. */
const MAX_SKEW_MS = 5 * 60 * 1000
/** How long a seen nonce is remembered. */
const REMEMBER_MS = 2 * MAX_SKEW_MS + 60_000

/** Frame direction: `p` = phone→desktop, `d` = desktop→phone. */
export type Dir = 'p' | 'd'

/** Minimal storage, so tests can pass their own. */
export type KeyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const enc = new TextEncoder()

/** base64url without padding → bytes; null if malformed. */
function fromB64(s: string): Uint8Array<ArrayBuffer> | null {
  try {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    return Uint8Array.from(b, (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

/** bytes → base64url without padding. */
function toB64(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) {
    s += String.fromCharCode(b)
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** HKDF-SHA-256(salt = empty, `ikm`, `info`) to `bits` bits. */
async function hkdf(
  ikm: Uint8Array<ArrayBuffer>,
  info: string,
  bits: number
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  const out = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: enc.encode(info) },
    key,
    bits
  )
  return new Uint8Array(out)
}

/** A paired relay: its channel id and frame key. */
export class Relay {
  private seen = new Map<string, number>()

  private constructor(
    /** The relay channel id (32 lowercase hex characters). */
    readonly channel: string,
    /** The number the computer shows too: `123 456`. */
    readonly number: string,
    private readonly aead: CryptoKey,
    /** Seals what stays on this phone. */
    private readonly own: CryptoKey
  ) {}

  /** The relay for base64url key `b64`; null unless it is 32 bytes. */
  static async fromKey(b64: string): Promise<Relay | null> {
    const k = fromB64(b64)
    if (!k || k.length !== 32) {
      return null
    }
    const ch = await hkdf(k, 'nexum/v1/relay-channel', 128)
    const channel = [...ch].map((b) => b.toString(16).padStart(2, '0')).join('')
    const four = await hkdf(k, 'nexum/v1/relay-number', 32)
    const digits = String(new DataView(four.buffer).getUint32(0) % 1_000_000).padStart(6, '0')
    const number = `${digits.slice(0, 3)} ${digits.slice(3)}`
    const aes = async (info: string) =>
      crypto.subtle.importKey('raw', await hkdf(k, info, 256), 'AES-GCM', false, [
        'encrypt',
        'decrypt'
      ])
    return new Relay(
      channel,
      number,
      await aes('nexum/v1/relay-key'),
      await aes('nexum/v1/phone-store')
    )
  }

  /** Seals `value` to stay on this phone under `name`. */
  async lock(name: string, value: unknown): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const how = { name: 'AES-GCM', iv, additionalData: enc.encode(name) }
    const ct = await crypto.subtle.encrypt(how, this.own, enc.encode(JSON.stringify(value)))
    return toB64(iv) + toB64(new Uint8Array(ct))
  }

  /** What `lock` sealed under `name`; null when it was another pairing's. */
  async unlock(name: string, sealed: string): Promise<unknown> {
    const iv = fromB64(sealed.slice(0, 16))
    const ct = fromB64(sealed.slice(16))
    if (!iv || !ct) {
      return null
    }
    const how = { name: 'AES-GCM', iv, additionalData: enc.encode(name) }
    return crypto.subtle.decrypt(how, this.own, ct).then(
      (plain) => JSON.parse(new TextDecoder().decode(plain)),
      () => null
    )
  }

  /** `"nexum/v1/relay" || channel || dir`. */
  private aad(dir: Dir) {
    return enc.encode(`nexum/v1/relay${this.channel}${dir}`)
  }

  /** Seals `msg` for `dir` with `t = now`. */
  async seal(msg: object, dir: Dir = 'p', now = Date.now()): Promise<string> {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const plain = enc.encode(JSON.stringify({ ...msg, t: now }))
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: this.aad(dir) },
      this.aead,
      plain
    )
    const out = new Uint8Array(12 + ct.byteLength)
    out.set(iv)
    out.set(new Uint8Array(ct), 12)
    return toB64(out)
  }

  /** Opens a frame sent towards `dir`; null if forged, stale or seen before. Drops `t`. */
  async open(frame: string, dir: Dir = 'd', now = Date.now()): Promise<object | null> {
    const bytes = fromB64(frame)
    if (!bytes || bytes.length < 28) {
      return null
    }
    const nonce = toB64(bytes.slice(0, 12))
    for (const [n, at] of this.seen) {
      if (now - at >= REMEMBER_MS) {
        this.seen.delete(n)
      }
    }
    if (this.seen.has(nonce)) {
      return null
    }
    let msg: Record<string, unknown>
    try {
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: this.aad(dir) },
        this.aead,
        bytes.slice(12)
      )
      msg = JSON.parse(new TextDecoder().decode(plain))
    } catch {
      return null
    }
    if (typeof msg.t !== 'number' || Math.abs(now - msg.t) > MAX_SKEW_MS) {
      return null
    }
    this.seen.set(nonce, now)
    delete msg.t
    return msg
  }
}

/** The relay of a pairing `link`, whose key replaces the stored one; null when it has none. */
export async function keyFromLink(
  link: string,
  storage: KeyStorage = localStorage
): Promise<Relay | null> {
  const key = link.trim().split('#').at(-1) ?? ''
  const relay = await Relay.fromKey(key)
  if (relay) {
    storage.setItem(KEY_STORE, key)
  }
  return relay
}

/** The relay for this phone: a key in `hash` (a fresh scan), else the stored one, else null. */
export async function keyFromFragment(
  hash: string,
  storage: KeyStorage = localStorage
): Promise<Relay | null> {
  const fresh = hash && (await keyFromLink(hash, storage))
  if (fresh) {
    return fresh
  }
  const saved = storage.getItem(KEY_STORE)
  return saved ? Relay.fromKey(saved) : null
}
