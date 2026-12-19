/**
 * The contextual-tour callout: a non-modal popover beside the step's target, with progress dots,
 * "1 of 3", Back / Next (Finish on the last step) and ✕. Esc skips the tour.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import * as PopoverPrimitive from 'radix-ui/popover'
import { ArrowLeft, ArrowRight, X } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { cn } from '../../lib/cn'
import { useTours } from './store'
import { findTarget, TOURS } from './tours'

/** Orca's dots: the current one long, done ones dimmer than the ones to come. */
function ProgressDots({ current, total }: { current: number; total: number }) {
  const { t } = useTranslation()
  if (total < 2) {
    return <span className="h-1.5 w-4" />
  }
  return (
    <div
      role="progressbar"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={current + 1}
      aria-label={t('tours.stepAria', { current: current + 1, total })}
      className="flex items-center gap-1.5"
    >
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn(
            'h-1.5 rounded-full transition-all duration-200 ease-out',
            i === current ? 'w-4 bg-foreground' : 'w-1.5',
            i < current && 'bg-foreground/55',
            i > current && 'bg-foreground/20'
          )}
        />
      ))}
      <span className="ml-1 text-[11px] font-medium text-muted-foreground">
        {t('tours.stepOf', { current: current + 1, total })}
      </span>
    </div>
  )
}

/** The active tour's callout, or nothing. Mounted once, at the app's root. */
export function TourOverlay() {
  const { t } = useTranslation()
  const titleId = useId()
  const active = useTours((s) => s.active)
  const { next, back, close } = useTours.getState()
  if (!active) {
    return null
  }
  const steps = TOURS[active.id]
  const step = steps[active.step]
  const target = findTarget(step)
  // A target that left the screen (a page change) ends the tour rather than floating nowhere.
  if (!target) {
    queueMicrotask(close)
    return null
  }
  const last = active.step === steps.length - 1
  return (
    <PopoverPrimitive.Root key={`${active.id}:${active.step}`} open modal={false}>
      <PopoverPrimitive.Anchor virtualRef={{ current: target }} />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side={step.side ?? 'right'}
          sideOffset={12}
          collisionPadding={12}
          aria-labelledby={titleId}
          aria-live="polite"
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={close}
          className="tour-panel z-[70] w-[min(20rem,calc(100vw-1.5rem))] animate-in rounded-lg border p-4 text-popover-foreground duration-200 ease-out fade-in-0 zoom-in-95 outline-none"
        >
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={last ? t('tours.dismiss') : t('tours.skip')}
            onClick={close}
            className="absolute top-2 right-2"
          >
            <X />
          </Button>
          <h2 id={titleId} className="pr-6 text-sm font-semibold tracking-tight">
            {t(`tours.${step.key}.title`)}
          </h2>
          <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
            {t(`tours.${step.key}.body`)}
          </p>
          <div className="mt-3.5 flex items-center justify-between gap-3">
            <ProgressDots current={active.step} total={steps.length} />
            <div className="flex items-center gap-1.5">
              {active.step > 0 && (
                <Button variant="ghost" size="xs" onClick={back}>
                  <ArrowLeft />
                  {t('tours.back')}
                </Button>
              )}
              <Button size="xs" onClick={next}>
                {last ? t('tours.finish') : t('tours.next')}
                {!last && <ArrowRight />}
              </Button>
            </div>
          </div>
          <PopoverPrimitive.Arrow width={18} height={8} className="tour-arrow" />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
