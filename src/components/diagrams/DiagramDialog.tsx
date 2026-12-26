/**
 * The expand window for a drawn diagram: the SVG as an image with zoom buttons, scrolled to pan.
 * A small take on Orca's PanZoomImageDialog (https://github.com/stablyai/orca), MIT.
 */
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogTitle } from '../ui/dialog'

const STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]

/** A standalone diagram: SVG markup with its colours pinned, and the page colour behind it. */
export type RenderedDiagram = { svg: string; background?: string }

/** The SVG as a data URL with its viewBox size, or null when it has none. */
function svgImage(svg: string): { url: string; width: number; height: number } | null {
  // Re-serialized as XML: HTML-serialized SVG may hold &nbsp;, which an image document rejects.
  const element = new DOMParser().parseFromString(svg, 'text/html').querySelector('svg')
  const [, , width = 0, height = 0] = (element?.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  if (!element || !(width > 0 && height > 0)) {
    return null
  }
  const xml = new XMLSerializer().serializeToString(element)
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`, width, height }
}

/** Opens `diagram` in a large window; `onClose` runs when it is dismissed. */
export function DiagramDialog({
  diagram,
  onClose
}: {
  diagram: RenderedDiagram
  onClose: () => void
}) {
  const { t } = useTranslation()
  const image = useMemo(() => svgImage(diagram.svg), [diagram.svg])
  const [step, setStep] = useState(STEPS.indexOf(1))
  const scale = STEPS[step]!
  const button =
    'grid size-6 flex-none place-items-center rounded hover:bg-accent-soft hover:text-foreground disabled:opacity-50'
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="flush" className="h-[85vh] w-[90vw] max-w-[90vw] grid-rows-[auto_1fr]">
        <div className="flex items-center gap-1 border-b px-4 py-2 text-xs text-muted-foreground">
          <DialogTitle className="mr-auto text-sm text-foreground">
            {t('diagrams.title')}
          </DialogTitle>
          <button
            type="button"
            className={button}
            aria-label={t('diagrams.zoomOut')}
            disabled={step === 0}
            onClick={() => setStep(step - 1)}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className={button}
            aria-label={t('diagrams.fit')}
            onClick={() => setStep(STEPS.indexOf(1))}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className={button}
            aria-label={t('diagrams.zoomIn')}
            disabled={step === STEPS.length - 1}
            onClick={() => setStep(step + 1)}
          >
            <ZoomIn size={14} />
          </button>
          <span className="mr-8 ml-1 w-10 tabular-nums">
            {t('diagrams.zoom', { pct: Math.round(scale * 100) })}
          </span>
        </div>
        <div
          className="min-h-0 overflow-auto p-6"
          style={diagram.background ? { backgroundColor: diagram.background } : undefined}
        >
          {image ? (
            // Sized, not CSS-scaled, so the SVG redraws sharply at every zoom; scrolling pans.
            <img
              src={image.url}
              alt={t('diagrams.title')}
              draggable={false}
              className="mx-auto max-w-none"
              style={{ width: image.width * scale, height: image.height * scale }}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
