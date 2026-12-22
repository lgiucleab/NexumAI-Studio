/**
 * The speech models for dictation: which are on this computer, running downloads (they go on when
 * Settings closes) and which one is in use.
 */
import { Channel } from '@tauri-apps/api/core'
import { create } from 'zustand'
import * as api from '../lib/api'
import type { ApiError, SpeechModel } from '../lib/api'
import { setChatPrefs, useChatPrefs } from '../lib/chat-prefs'
import { toastError } from '../lib/toast'

/** The models' names (names, not language). */
export const SPEECH_NAMES: Record<string, string> = {
  'parakeet-v3': 'Parakeet v3',
  'whisper-small': 'Whisper small',
  'whisper-tiny': 'Whisper tiny'
}

/** The store. */
export type SpeechStore = {
  /** Null until read. */
  models: SpeechModel[] | null
  /** Running downloads: model id → bytes so far. */
  loading: Record<string, number>
  /** Reads the models; a failure is left for the next try. */
  load(): Promise<void>
  download(id: string): Promise<void>
  stop(id: string): Promise<void>
  remove(id: string): Promise<void>
}

/** The model dictation uses: the chosen one, else the first on this computer. */
export function modelInUse(models: SpeechModel[] | null, chosen: string): string | null {
  const here = models?.filter((m) => m.downloaded) ?? []
  return (here.find((m) => m.id === chosen) ?? here[0])?.id ?? null
}

/** The model in use, or null when there is none yet. */
export function useModelInUse(): string | null {
  const models = useSpeech((s) => s.models)
  const chosen = useChatPrefs((s) => s.speechModel)
  return modelInUse(models, chosen)
}

/** The speech store. */
export const useSpeech = create<SpeechStore>()((set, get) => ({
  models: null,
  loading: {},
  async load() {
    const models = await api.speechModels().catch(() => null)
    if (models) {
      set({ models })
    }
  },
  async download(id) {
    if (id in get().loading) {
      return
    }
    set((s) => ({ loading: { ...s.loading, [id]: 0 } }))
    const progress = new Channel<number>()
    progress.onmessage = (bytes) =>
      set((s) => (id in s.loading ? { loading: { ...s.loading, [id]: bytes } } : s))
    try {
      const whole = await api.speechDownload(id, progress)
      if (whole && !modelInUse(get().models, useChatPrefs.getState().speechModel)) {
        setChatPrefs({ speechModel: id })
      }
    } catch (e) {
      toastError(e as ApiError)
    }
    set((s) => {
      const { [id]: _done, ...loading } = s.loading
      return { loading }
    })
    await get().load()
  },
  async stop(id) {
    await api.speechStop(id).catch((e: ApiError) => toastError(e))
  },
  async remove(id) {
    await api.speechDelete(id).catch((e: ApiError) => toastError(e))
    await get().load()
  }
}))
