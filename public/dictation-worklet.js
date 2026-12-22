/**
 * Dictation's audio worklet: collects a tenth of a second of microphone sound (mono, at the
 * device's own rate) and posts it to the page. A plain file, because a worklet must be a
 * same-origin script under Nexum's content policy.
 */
class DictationProcessor extends AudioWorkletProcessor {
  /** Starts with an empty frame. */
  constructor() {
    super()
    this.size = Math.round(sampleRate / 10)
    this.frame = new Float32Array(this.size)
    this.used = 0
  }

  /** Copies a block (128 samples) into the frame, posting it whenever it is full. */
  process(inputs) {
    let block = inputs[0]?.[0]
    while (block?.length) {
      const part = block.subarray(0, this.size - this.used)
      this.frame.set(part, this.used)
      this.used += part.length
      block = block.subarray(part.length)
      if (this.used === this.size) {
        this.port.postMessage(this.frame, [this.frame.buffer])
        this.frame = new Float32Array(this.size)
        this.used = 0
      }
    }
    return true
  }
}

registerProcessor('dictation', DictationProcessor)
