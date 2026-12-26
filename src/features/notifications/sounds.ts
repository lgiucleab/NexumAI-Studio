/**
 * The sounds a notification can have besides the system's (Phase 4 §6.9.1): two that Nexum makes
 * itself, so no file is shipped, and the user's own files, saved as `file:` and their path.
 */
import { soundRead } from '../../lib/api'

/** A tone: when it starts and how long it rings (seconds), and how high it is (Hz). */
type Tone = [at: number, long: number, hertz: number]

/** The sounds Nexum has. */
const OWN: Record<string, Tone[]> = {
  chime: [
    [0, 0.5, 784],
    [0.13, 0.6, 1175]
  ],
  knock: [
    [0, 0.09, 190],
    [0.14, 0.09, 170]
  ]
}

/** What can be picked without a file, in order. */
export const SOUNDS = ['system', 'none', ...Object.keys(OWN)]
/** What a sound that is a file is saved as, before its path. */
export const FILE = 'file:'

const RATE = 22_050

/** Tones as a WAV file: 16 bits, one channel, each tone fading out. */
export function wav(tones: Tone[]): ArrayBuffer {
  const count = Math.ceil(RATE * Math.max(...tones.map(([at, long]) => at + long)))
  const view = new DataView(new ArrayBuffer(44 + count * 2))
  const text = (at: number, s: string) =>
    [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + count * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, count * 2, true)
  for (let i = 0; i < count; i++) {
    let sum = 0
    for (const [at, long, hertz] of tones) {
      const t = i / RATE - at
      if (t >= 0 && t < long) {
        // The first 4 ms rise, or it would click.
        const loud = Math.min(1, t / 0.004) * (1 - t / long) ** 2
        sum += loud * Math.sin(2 * Math.PI * hertz * t)
      }
    }
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sum * 0.6)) * 32_767, true)
  }
  return view.buffer
}

/** What plays now: several agents that finish together make one sound. */
let playing: HTMLAudioElement | null = null

/** Plays a sound; rejects when its file is gone or this system can't play it. */
export async function play(sound: string, volume: number): Promise<void> {
  const own = OWN[sound]
  if (!own && !sound.startsWith(FILE)) {
    return
  }
  if (playing && !playing.ended && !playing.paused) {
    return
  }
  const bytes = own ? wav(own) : await soundRead(sound.slice(FILE.length))
  const url = URL.createObjectURL(new Blob([bytes]))
  const audio = new Audio(url)
  playing = audio
  audio.volume = volume
  audio.addEventListener('ended', () => URL.revokeObjectURL(url))
  try {
    await audio.play()
  } catch (e) {
    playing = null
    URL.revokeObjectURL(url)
    throw e
  }
}
