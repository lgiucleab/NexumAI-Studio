/**
 * One dictation: the microphone, and the pieces of speech it sends to the model on this computer
 * one after another. Outside React, so words still arrive after the composer has gone.
 */
import * as api from '../../../lib/api'
import { useChatPrefs } from '../../../lib/chat-prefs'
import { cutAt, loudness, pack, PIECE_FRAMES, type Frame, rewrite } from './speech'

/** After Stop the microphone stays on this long, so the last syllable is not cut. */
const TAIL_MS = 200

/** What a dictation tells its composer. */
export type Listener = {
  /** Words, in the order they were said. */
  onText: (text: string) => void
  /** Every tenth of a second: how many have passed, and how loud the last one was. */
  onFrame: (count: number, loud: number) => void
  /** The microphone went away by itself. */
  onLost: () => void
}

/** A running dictation. */
export class Recording {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private frames: Frame[] = []
  private count = 0
  private closed = false
  /** The pieces being turned into words, in order. */
  private words: Promise<void> = Promise.resolve()
  private failure: unknown = null

  constructor(
    private readonly model: string,
    private readonly listener: Listener
  ) {}

  /** Opens the microphone (the system may ask first) and starts listening. */
  async start(): Promise<void> {
    if (!navigator.mediaDevices) {
      throw new DOMException('no microphone access', 'NotFoundError')
    }
    // The model loads while the user talks; a failure shows with the first piece.
    api.speechLoad(this.model, useChatPrefs.getState().speechLanguage).catch(() => {})
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      // At the device's own rate: asking for 16 kHz can give silence on macOS (as Orca found).
      this.context = new AudioContext()
      await Promise.all([
        this.context.resume(),
        this.context.audioWorklet.addModule('/dictation-worklet.js')
      ])
      if (this.closed) {
        this.close()
        return
      }
      const node = new AudioWorkletNode(this.context, 'dictation', {
        channelCount: 1,
        channelCountMode: 'explicit'
      })
      node.port.onmessage = (e: MessageEvent<Float32Array>) => this.take(e.data)
      this.context
        .createMediaStreamSource(this.stream)
        .connect(node)
        .connect(this.context.destination)
      this.stream.getAudioTracks()[0]?.addEventListener('ended', this.listener.onLost)
    } catch (e) {
      this.close()
      throw e
    }
  }

  /** Stops listening and waits for the last words; throws when a piece could not be written down. */
  async finish(): Promise<void> {
    if (!this.closed) {
      await new Promise((done) => setTimeout(done, TAIL_MS))
      this.send(this.frames.length)
      this.close()
    }
    await this.words
    if (this.failure) {
      throw this.failure
    }
  }

  /** Stops listening and forgets what was not written down yet. */
  cancel() {
    this.listener.onText = () => {}
    this.frames = []
    this.close()
  }

  /** Lets go of the microphone. */
  private close() {
    this.closed = true
    this.stream?.getTracks().forEach((track) => track.stop())
    if (this.context && this.context.state !== 'closed') {
      void this.context.close()
    }
  }

  /** One more tenth of a second. */
  private take(samples: Float32Array) {
    if (this.closed) {
      return
    }
    const loud = loudness(samples)
    this.frames.push({ samples, loud })
    this.count += 1
    this.listener.onFrame(this.count, loud)
    if (this.frames.length >= PIECE_FRAMES) {
      this.send(cutAt(this.frames))
    }
  }

  /** Sends the first `n` frames to the model, after the pieces before them. */
  private send(n: number) {
    const piece = this.frames.splice(0, n)
    const rate = this.context?.sampleRate
    if (piece.length === 0 || !rate) {
      return
    }
    const audio = pack(piece)
    this.words = this.words.then(async () => {
      try {
        const { speechLanguage, speechWords } = useChatPrefs.getState()
        const text = await api.speechTranscribe(this.model, speechLanguage, rate, audio)
        if (text) {
          this.listener.onText(rewrite(text, speechWords))
        }
      } catch (e) {
        this.failure ??= e
      }
    })
  }
}
