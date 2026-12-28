/** The speech models: which one is used, and downloads with progress. */
import { beforeEach, expect, test, vi } from 'vitest'
import type { SpeechModel } from '../lib/api'
import { setChatPrefs, useChatPrefs } from '../lib/chat-prefs'

let here: string[] = []
let finish: (whole: boolean) => void = () => {}
let tell: (bytes: number) => void = () => {}
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage: (n: number) => void = () => {}
  }
}))
vi.mock('../lib/api', () => ({
  speechModels: async () => ['a', 'b'].map((id) => model(id, here.includes(id))),
  speechDownload: (id: string, progress: { onmessage: (n: number) => void }) => {
    tell = (n) => progress.onmessage(n)
    return new Promise<boolean>((done) => {
      finish = (whole) => {
        here = whole ? [...here, id] : here
        done(whole)
      }
    })
  }
}))
const { modelInUse, useSpeech } = await import('./speech')

/** A model called `id`. */
const model = (id: string, downloaded: boolean): SpeechModel => ({
  id,
  bytes: 100,
  downloaded,
  languages: []
})

beforeEach(async () => {
  here = []
  setChatPrefs({ speechModel: '' })
  await useSpeech.getState().load()
})

test('the chosen model is used while it is here, else the first that is', () => {
  expect(modelInUse(null, 'a')).toBeNull()
  expect(modelInUse([model('a', false)], 'a')).toBeNull()
  expect(modelInUse([model('a', true), model('b', true)], 'b')).toBe('b')
  expect(modelInUse([model('a', true), model('b', false)], 'b')).toBe('a')
})

test('a download shows its progress, and the first model is used at once', async () => {
  const done = useSpeech.getState().download('b')
  expect(useSpeech.getState().loading).toEqual({ b: 0 })
  tell(40)
  expect(useSpeech.getState().loading).toEqual({ b: 40 })
  finish(true)
  await done
  expect(useSpeech.getState().loading).toEqual({})
  expect(useChatPrefs.getState().speechModel).toBe('b')
  // A second one does not take over.
  const second = useSpeech.getState().download('a')
  finish(true)
  await second
  expect(useChatPrefs.getState().speechModel).toBe('b')
})

test('a stopped download leaves nothing chosen', async () => {
  const done = useSpeech.getState().download('a')
  finish(false)
  await done
  expect(useChatPrefs.getState().speechModel).toBe('')
  expect(useSpeech.getState().loading).toEqual({})
})
