/** A changed picture before and after: side by side, swiped, or one over the other. */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { imageType } from '../../components/editor/markdown/images'
import { Slider } from '../../components/ui/slider'
import * as api from '../../lib/api'
import type { ApiError, GitTarget } from '../../lib/api'
import { fileSize } from '../../lib/format'
import { toastError } from '../../lib/toast'
import { Segmented } from '../settings/rows'

/** Whether `path` is a picture the app can draw. */
export const isPicture = (path: string) => /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg)$/i.test(path)

/** One side: a blob URL and its bytes' size. */
type Side = { url: string; size: number }
type Mode = 'side' | 'swipe' | 'overlay'

/** How far one arrow key moves the edge, in percent. */
const STEP = 5

/** Reads both sides; undefined while reading, null for a side that isn't there. */
function useSides(target: GitTarget, path: string, base?: string, version?: unknown) {
  const [sides, setSides] = useState<{ before: Side | null; after: Side | null }>()
  const latest = useRef(target)
  latest.current = target
  useEffect(() => {
    let gone = false
    const urls: string[] = []
    const read = async (before: boolean): Promise<Side | null> => {
      const bytes = await api.reviewPicture(latest.current, path, before, base)
      if (bytes.byteLength === 0) {
        return null
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: imageType(path) }))
      if (gone) {
        URL.revokeObjectURL(url)
      } else {
        urls.push(url)
      }
      return { url, size: bytes.byteLength }
    }
    Promise.all([read(true), read(false)])
      .then(([before, after]) => gone || setSides({ before, after }))
      .catch((e: ApiError) => gone || toastError(e))
    return () => {
      gone = true
      urls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [path, base, version])
  return sides
}

/** `version` is anything that changes when the file does, so the picture is read again. */
export function Pictures(p: { target: GitTarget; path: string; base?: string; version?: unknown }) {
  const { t } = useTranslation()
  const sides = useSides(p.target, p.path, p.base, p.version)
  const [mode, setMode] = useState<Mode>('side')
  if (!sides) {
    return null
  }
  const { before, after } = sides
  const caption = (side: 'before' | 'after', s: Side) =>
    t('review.picture.sized', { side: t(`review.picture.${side}`), size: fileSize(s.size) })
  return (
    <div className="flex flex-col gap-3 pb-3">
      {before && after && (
        <Segmented<Mode>
          label={t('review.picture.mode')}
          value={mode}
          options={[
            { value: 'side', label: t('review.picture.side') },
            { value: 'swipe', label: t('review.picture.swipe') },
            { value: 'overlay', label: t('review.picture.overlay') }
          ]}
          onChange={setMode}
        />
      )}
      {before && after && mode === 'swipe' ? (
        <Swipe before={before.url} after={after.url} />
      ) : before && after && mode === 'overlay' ? (
        <Overlay before={before.url} after={after.url} />
      ) : (
        <div className="flex flex-wrap gap-3">
          {(['before', 'after'] as const).map((side) => {
            const s = sides[side]
            return (
              s && (
                <figure key={side} className="min-w-40 flex-1">
                  <div className="flex justify-center rounded-[9px] border border-border bg-default p-2">
                    <img
                      src={s.url}
                      alt={t(`review.picture.${side}`)}
                      className="max-h-[60vh] max-w-full object-contain"
                    />
                  </div>
                  <figcaption className="pt-1.5 text-center text-[12.5px] text-faint">
                    {caption(side, s)}
                  </figcaption>
                </figure>
              )
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Both pictures in one frame, the old one on top as `style` shows it. */
function Stacked(p: { before: string; after: string; style: React.CSSProperties }) {
  const { t } = useTranslation()
  return (
    <>
      <img
        src={p.after}
        alt={t('review.picture.after')}
        draggable={false}
        className="max-h-[60vh] max-w-full object-contain"
      />
      <img
        src={p.before}
        alt={t('review.picture.before')}
        draggable={false}
        className="absolute inset-0 size-full object-contain"
        style={p.style}
      />
    </>
  )
}

/** The old picture left of an edge, the new one right of it; drag it or use the arrow keys. */
function Swipe({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation()
  const [at, setAt] = useState(50)
  const box = useRef<HTMLDivElement>(null)
  const move = (to: number) => setAt(Math.min(100, Math.max(0, Math.round(to))))
  const follow = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect()
    if (r?.width) {
      move(((e.clientX - r.left) / r.width) * 100)
    }
  }
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div
        ref={box}
        className="relative touch-none overflow-hidden rounded-[9px] border border-border bg-default select-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          follow(e)
        }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && follow(e)}
      >
        <Stacked before={before} after={after} style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }} />
        <div
          role="slider"
          tabIndex={0}
          aria-label={t('review.picture.swipe')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={at}
          onKeyDown={(e) => {
            const by = { ArrowLeft: -STEP, ArrowDown: -STEP, ArrowRight: STEP, ArrowUp: STEP }[
              e.key
            ]
            if (by) {
              e.preventDefault()
              move(at + by)
            }
          }}
          className="absolute inset-y-0 w-0.5 -translate-x-1/2 cursor-ew-resize bg-theme-accent outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ left: `${at}%` }}
        />
      </div>
      <p className="text-[12.5px] text-faint">{t('review.picture.hint')}</p>
    </div>
  )
}

/** The old picture over the new one; the slider fades it out. */
function Overlay({ before, after }: { before: string; after: string }) {
  const { t } = useTranslation()
  const [shown, setShown] = useState(50)
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="relative overflow-hidden rounded-[9px] border border-border bg-default">
        <Stacked before={before} after={after} style={{ opacity: 1 - shown / 100 }} />
      </div>
      <div className="flex w-72 max-w-full items-center gap-3 text-[12.5px] text-faint">
        <span>{t('review.picture.before')}</span>
        <Slider
          value={[shown]}
          max={100}
          step={STEP}
          onValueChange={([v]) => setShown(v ?? 0)}
          thumbLabels={[t('review.picture.overlay')]}
        />
        <span>{t('review.picture.after')}</span>
      </div>
    </div>
  )
}
