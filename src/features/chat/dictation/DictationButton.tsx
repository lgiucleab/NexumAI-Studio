/**
 * Dictation in the composer's foot (Phase 4 §6.2.14): the microphone button (press to start and
 * stop, or hold to talk) and the chip with the time, the loudness and a way to discard.
 */
import { LoaderCircle, Mic, X } from 'lucide-react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Tip } from '../../../components/ui/tooltip'
import { cn } from '../../../lib/cn'
import { clock } from './speech'
import type { Dictation } from './useDictation'

/** A press this long is "hold to talk": letting go stops (Orca's threshold). */
const HOLD_MS = 300

/** The microphone button. */
export function DictationButton({ d }: { d: Dictation }) {
  const { t } = useTranslation()
  const pressedAt = useRef<number | null>(null)
  const on = d.state === 'starting' || d.state === 'recording'
  const label = t(on ? 'chat.dictate.stop' : d.ready ? 'chat.dictate.start' : 'chat.dictate.setUp')
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={on}
        disabled={d.state === 'finishing'}
        onPointerDown={(e) => {
          if (e.button !== 0 || !d.ready) {
            return
          }
          if (on) {
            void d.finish()
            return
          }
          // Letting go counts wherever the pointer is by then.
          e.currentTarget.setPointerCapture?.(e.pointerId)
          pressedAt.current = performance.now()
          d.start()
        }}
        onPointerUp={() => {
          const held = pressedAt.current !== null && performance.now() - pressedAt.current
          pressedAt.current = null
          if (held && held >= HOLD_MS) {
            void d.finish()
          }
        }}
        onClick={(e) => {
          // The pointer was handled above; this is the keyboard, or there is no model yet.
          if (!d.ready) {
            d.start()
          } else if (e.detail === 0) {
            void (on ? d.finish() : d.start())
          }
        }}
        className={cn(
          'grid size-8 flex-none place-items-center rounded-full text-muted-foreground hover:bg-default hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50',
          on && 'bg-danger/15 text-danger hover:bg-danger/25 hover:text-danger'
        )}
      >
        <Mic aria-hidden className="size-4" />
      </button>
    </Tip>
  )
}

/** The chip shown while recording, and while the last words are written down. */
export function DictationChip({ d }: { d: Dictation }) {
  const { t } = useTranslation()
  if (d.state === 'idle') {
    return null
  }
  if (d.state === 'finishing') {
    return (
      <span
        role="status"
        className="inline-flex h-6 items-center gap-1.5 rounded-md bg-default px-2 text-xs whitespace-nowrap text-muted-foreground"
      >
        <LoaderCircle aria-hidden className="size-3 motion-safe:animate-spin" />
        {t('chat.dictate.working')}
      </span>
    )
  }
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-md bg-danger/15 pr-0.5 pl-2 text-xs whitespace-nowrap text-danger tabular-nums">
      <span aria-hidden className="size-1.5 rounded-full bg-danger motion-safe:animate-pulse" />
      <span role="timer" aria-label={t('chat.dictate.recording')}>
        {clock(d.seconds)}
      </span>
      <span aria-hidden className="flex h-3 items-end gap-px">
        {d.levels.map((loud, i) => (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- the bars are places, not things
            key={i}
            className="w-0.5 rounded-full bg-danger"
            // Speech is around 0.05 to 0.2; the root spreads it over the height.
            style={{ height: `${Math.max(15, Math.min(100, Math.sqrt(loud * 4) * 100))}%` }}
          />
        ))}
      </span>
      <Tip label={t('chat.dictate.cancel')}>
        <button
          type="button"
          aria-label={t('chat.dictate.cancel')}
          onClick={d.cancel}
          className="grid size-6 place-items-center rounded hover:bg-danger/20"
        >
          <X aria-hidden className="size-3" />
        </button>
      </Tip>
    </span>
  )
}
