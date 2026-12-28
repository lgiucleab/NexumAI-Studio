/**
 * Dictation's plain parts: cutting a recording into pieces a model can take, packing them for the
 * backend, and the spaces dictated words need where they land.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

import type { SpokenWord } from '../../../lib/chat-prefs'

/** A tenth of a second of sound, and how loud it is (RMS, 0 to 1). */
export type Frame = { samples: Float32Array; loud: number }

/** Whisper hears at most 30 seconds at once, so a piece ends before that. */
export const PIECE_FRAMES = 280

/** How far back from its end a piece looks for a pause to end at. */
const SEARCH_FRAMES = 50

/** The loudness of some sound. */
export function loudness(samples: Float32Array): number {
  let sum = 0
  for (const s of samples) {
    sum += s * s
  }
  return Math.sqrt(sum / Math.max(1, samples.length))
}

/** Where to end a full piece: after the quietest frame of its last seconds, so no word is cut. */
export function cutAt(frames: Frame[]): number {
  let best = frames.length - 1
  for (let i = frames.length - 1; i >= Math.max(0, frames.length - SEARCH_FRAMES); i--) {
    if (frames[i].loud < frames[best].loud) {
      best = i
    }
  }
  return best + 1
}

/** The frames as base64 of 16-bit little-endian PCM. */
export function pack(frames: Frame[]): string {
  const pcm = new DataView(new ArrayBuffer(frames.reduce((n, f) => n + f.samples.length * 2, 0)))
  let at = 0
  for (const { samples } of frames) {
    for (const s of samples) {
      pcm.setInt16(at, Math.max(-1, Math.min(1, s)) * 32767, true)
      at += 2
    }
  }
  const bytes = new Uint8Array(pcm.buffer)
  let text = ''
  // In parts: a call takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(text)
}

/** Seconds as m:ss. */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

// Chinese and Japanese don't space words; Korean does.
const UNSPACED = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uff9f\uffe0-\uffef]`
/** Texts that end so that nothing goes between them and the next. */
const OPEN_END = new RegExp(
  String.raw`(?:^|\s|${UNSPACED}|[(\[{\u201c\u2018\u00ab\u201e"'${'`'}])$`,
  'u'
)
/** Texts that start so that nothing goes between them and the last. */
const OPEN_START = new RegExp(
  String.raw`^(?:$|\s|${UNSPACED}|[,.;:!?%)\]}\u201d\u2019\u00bb])`,
  'u'
)

/** A script whose words aren't set apart: there a word is changed wherever it stands. */
const GLUED = new RegExp(String.raw`${UNSPACED}|[\p{Script=Hangul}\p{Script=Thai}]`, 'u')

/**
 * `text` with the user's own words: each phrase that was heard, whole words only and in any case,
 * becomes what the user wants written. What was written is not looked at again.
 */
export function rewrite(text: string, words: SpokenWord[]): string {
  const known = words
    .map((w) => ({ heard: w.heard.trim().split(/\s+/).join(' '), write: w.write.trim() }))
    .filter((w) => w.heard && w.write)
    // The longest first, or "next" would take the start of "next um".
    .sort((a, b) => b.heard.length - a.heard.length)
  if (known.length === 0) {
    return text
  }
  const one = ({ heard }: SpokenWord) => {
    const letters = [...heard]
    const edge = (letter: string, look: string) =>
      GLUED.test(letter) ? '' : String.raw`(?${look}[\p{L}\p{N}_])`
    const body = heard.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replaceAll(' ', String.raw`\s+`)
    return `(${edge(letters[0], '<!')}${body}${edge(letters.at(-1)!, '!')})`
  }
  return text.replace(new RegExp(known.map(one).join('|'), 'giu'), (found, ...groups) => {
    const at = groups.slice(0, known.length).findIndex((g) => g !== undefined)
    return known[at]?.write ?? found
  })
}

/** Whether two texts touch without a space between them. */
const joins = (before: string, after: string) => OPEN_END.test(before) || OPEN_START.test(after)

/** Puts `spoken` in place of `start`..`end` of `text`, spaced; returns the text and the caret after it. */
export function insertSpoken(text: string, start: number, end: number, spoken: string) {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const added = `${joins(before, spoken) ? '' : ' '}${spoken}`
  const gap = joins(spoken, after) ? '' : ' '
  return { text: `${before}${added}${gap}${after}`, caret: before.length + added.length }
}
