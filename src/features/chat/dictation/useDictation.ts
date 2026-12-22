/**
 * Dictation in one composer: starts and stops the recording and puts the words in the box. When
 * the composer goes away meanwhile, the words go to where its chat finds them.
 */
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import i18n from '../../../i18n'
import type { ApiError } from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { useApp } from '../../../stores/app'
import { useSettings } from '../../../stores/settings'
import { useModelInUse, useSpeech } from '../../../stores/speech'
import { fillComposer } from '../mentions'
import { Recording } from './recording'

/** What dictation is doing. */
export type DictationState = 'idle' | 'starting' | 'recording' | 'finishing'

/** What the button and the chip need. */
export type Dictation = {
  state: DictationState
  /** A model is on this computer; without one, starting opens Settings. */
  ready: boolean
  /** Whole seconds recorded. */
  seconds: number
  /** The last loudnesses, oldest first. */
  levels: number[]
  start: () => void
  /** Stops and writes the rest down; true once every word is in. */
  finish: () => Promise<boolean>
  cancel: () => void
}

/** Bars in the chip. */
const BARS = 4
const FLAT: number[] = Array.from({ length: BARS }, () => 0)

/** Says why dictation stopped. */
function explain(e: unknown) {
  if (!(e instanceof DOMException)) {
    toastError(e as ApiError)
    return
  }
  const denied = e.name === 'NotAllowedError' || e.name === 'SecurityError'
  const key = denied ? 'chat.dictate.denied' : 'chat.dictate.noMicrophone'
  toast.error(i18n.t(key), { id: key })
}

/** Leaves late words for the chat `id`: in its box if shown again, else in what it opens with. */
function leaveFor(id: string, text: string) {
  if (!fillComposer(id, text)) {
    useApp.setState((s) => ({
      prefill: { ...s.prefill, [id]: [s.prefill[id], text].filter(Boolean).join(' ') }
    }))
  }
}

/** Dictation for the composer of `id`; `insert` puts words in its box. */
export function useDictation(id: string | undefined, insert: (text: string) => void): Dictation {
  const model = useModelInUse()
  const [state, setState] = useState<DictationState>('idle')
  const [seconds, setSeconds] = useState(0)
  const [levels, setLevels] = useState(FLAT)
  const run = useRef<Recording | null>(null)
  const put = useRef(insert)
  put.current = insert
  useEffect(() => {
    if (useSpeech.getState().models === null) {
      void useSpeech.getState().load()
    }
  }, [])
  // Leaving the chat ends the recording; what was said is kept.
  useEffect(
    () => () => {
      const left = run.current
      if (left) {
        run.current = null
        put.current = (text) => id && leaveFor(id, text)
        left.finish().catch(explain)
      }
    },
    [id]
  )

  /** Back to nothing, unless another recording has started since. */
  function end(of: Recording) {
    if (run.current === of) {
      run.current = null
      setState('idle')
    }
  }

  async function finish(): Promise<boolean> {
    const now = run.current
    if (!now) {
      return false
    }
    setState('finishing')
    try {
      await now.finish()
      return true
    } catch (e) {
      explain(e)
      return false
    } finally {
      end(now)
    }
  }

  async function start() {
    if (!model) {
      useSettings.getState().show('chat')
      return
    }
    if (run.current) {
      return
    }
    const now = new Recording(model, {
      onText: (text) => put.current(text),
      onFrame: (count, loud) => {
        setSeconds(Math.floor(count / 10))
        setLevels((l) => [...l.slice(1), loud])
      },
      onLost: () => {
        toast.error(i18n.t('chat.dictate.lost'), { id: 'chat.dictate.lost' })
        void finish()
      }
    })
    run.current = now
    setSeconds(0)
    setLevels(FLAT)
    setState('starting')
    try {
      await now.start()
      // Stopped while the microphone was opening: that stays.
      setState((s) => (s === 'starting' ? 'recording' : s))
    } catch (e) {
      explain(e)
      end(now)
    }
  }

  return {
    state,
    ready: model !== null,
    seconds,
    levels,
    start: () => void start(),
    finish,
    cancel: () => {
      const now = run.current
      if (now) {
        now.cancel()
        end(now)
      }
    }
  }
}
