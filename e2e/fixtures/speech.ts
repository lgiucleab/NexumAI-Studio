/** Dictation's models and words for the tests (Phase 4 §6.2.14); the microphone is Chromium's fake one. */
import type { SpeechModel } from '../../src/lib/api'

declare global {
  // Merges into the DOM's Window, which only an interface can do.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    /** The speech models on this computer (set by a test; none = none). */
    __speechHere?: string[]
  }
}

/** The models as the backend lists them. */
const models = (): SpeechModel[] =>
  (
    [
      ['parakeet-v3', 670_478_772],
      ['whisper-small', 375_485_327],
      ['whisper-tiny', 103_609_903]
    ] as const
  ).map(([id, bytes]) => ({
    id,
    bytes,
    downloaded: !!window.__speechHere?.includes(id),
    languages: id.startsWith('whisper') ? ['en', 'es'] : []
  }))

/** What the backend answers. */
export const speechReplies: Record<string, () => unknown> = {
  speech_models: models,
  speech_download: () => {
    window.__speechHere = ['parakeet-v3']
    return true
  },
  speech_transcribe: () => 'of five tries per minute.'
}
