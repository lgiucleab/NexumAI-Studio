/**
 * HEIC/HEIF and TIFF photos dropped or pasted into chat become JPEGs before they attach, since the
 * CLIs can't read those formats. One conversion at a time, each in a worker of its own.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { ConvertResponse } from './convert.worker'
import { convertibleKind } from './image-structure'

/** Phone photos are a few MB; large scans stay well under this. */
const MAX_INPUT = 64 * 1024 * 1024
/** A 48-megapixel HEIC decodes in a few seconds; a stuck decoder must not hold the queue. */
const TIMEOUT_MS = 60_000

/** A conversion that didn't happen: `pages` (a multi-page TIFF), `tooBig` or `failed`. */
export class ConvertError extends Error {
  /** Why: the composer's message for it. */
  readonly reason: 'pages' | 'tooBig' | 'failed'

  /** A refusal for `reason`. */
  constructor(reason: 'pages' | 'tooBig' | 'failed') {
    super(reason)
    this.reason = reason
  }
}

/** Turns an image's bytes into JPEG bytes. */
type Converter = (bytes: ArrayBuffer) => Promise<ArrayBuffer>

/** A worker per image, so a crashed or stuck decode takes nothing else with it. */
const inWorker: Converter = (bytes) => {
  const worker = new Worker(new URL('./convert.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Image conversion timed out')), TIMEOUT_MS)
    worker.onmessage = ({ data }: MessageEvent<ConvertResponse>) => {
      clearTimeout(timer)
      if (data.ok) {
        resolve(data.jpeg)
      } else {
        reject(data.reason === 'pages' ? new ConvertError('pages') : new Error(data.error))
      }
    }
    worker.onerror = () => {
      clearTimeout(timer)
      reject(new Error('Image converter failed'))
    }
    worker.postMessage(bytes, [bytes])
  }).finally(() => worker.terminate())
}

// Each conversion is a full-image decode: one at a time across every composer.
let queue: Promise<unknown> = Promise.resolve()

/**
 * `file` as the agents can read it: a HEIC/HEIF/TIFF (by content) becomes `<name>.jpg`; any other
 * file comes back as it is. Throws a `ConvertError` when a convertible image can't be converted.
 */
export async function convertForAgent(file: File, convert: Converter = inWorker): Promise<File> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  if (!convertibleKind(head)) {
    return file
  }
  if (file.size > MAX_INPUT) {
    throw new ConvertError('tooBig')
  }
  const run = queue.then(async () => convert(await file.arrayBuffer()))
  queue = run.catch(() => {})
  try {
    const jpeg = await run
    const name = `${file.name.replace(/\.[^.]*$/, '') || file.name}.jpg`
    return new File([jpeg], name, { type: 'image/jpeg' })
  } catch (e) {
    throw e instanceof ConvertError ? e : new ConvertError('failed')
  }
}
