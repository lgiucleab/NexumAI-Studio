/**
 * A Mermaid diagram drawn by pele, with its source and error in place of a diagram it can't draw,
 * and an optional Expand button that opens it in a window of its own.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Maximize2 } from 'lucide-react'
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { useTranslation } from 'react-i18next'
import { DiagramDialog, type RenderedDiagram } from './DiagramDialog'
import {
  mermaidSvgHasAuthoredLabelColors,
  readableMermaidLabels,
  standaloneMermaidSvg
} from './mermaid-colors'
import { mermaidRenderer } from './mermaid-renderer'
import './mermaid-diagrams.css'

/** Draws `content` as a diagram; `expandable` adds the Expand button. */
export default function MermaidBlock({
  content,
  expandable = false
}: {
  content: string
  expandable?: boolean
}) {
  const { t } = useTranslation()
  const idPrefix = `nexum-mermaid-${useId().replace(/[^\w-]/g, '')}`
  const [loadError, setLoadError] = useState<string | null>(null)
  const renderer = useSyncExternalStore(mermaidRenderer.subscribe, () =>
    mermaidRenderer.read(content)
  )
  useEffect(() => {
    if (renderer) {
      return
    }
    let cancelled = false
    mermaidRenderer.load(content).catch((error: unknown) => {
      if (!cancelled) {
        setLoadError(error instanceof Error ? error.message : t('diagrams.invalid'))
      }
    })
    return () => {
      cancelled = true
    }
  }, [content, renderer, t])
  const result = useMemo((): { svg: string } | { error: string } | null => {
    if (!renderer) {
      return loadError ? { error: loadError } : null
    }
    try {
      return { svg: renderer(content, idPrefix).svg }
    } catch (error) {
      return { error: error instanceof Error ? error.message : t('diagrams.invalid') }
    }
  }, [content, idPrefix, loadError, renderer, t])

  if (result && 'error' in result) {
    return (
      <div className="mermaid-block">
        <div className="mermaid-error">
          {t('diagrams.error')} {result.error}
        </div>
        <pre className="font-mono text-[13px] whitespace-pre-wrap">
          <code>{content}</code>
        </pre>
      </div>
    )
  }
  return expandable && result ? <Expandable svg={result.svg} /> : <Drawn svg={result?.svg} />
}

/** The drawn SVG; diagrams with authored label colours keep them readable across theme changes. */
function Drawn({ svg }: { svg?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const drawn = ref.current?.querySelector('svg')
    if (!drawn || !svg || !mermaidSvgHasAuthoredLabelColors(svg)) {
      return
    }
    readableMermaidLabels(drawn)
    const theme = new MutationObserver(() => readableMermaidLabels(drawn))
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => theme.disconnect()
  }, [svg])
  return (
    <div
      ref={ref}
      className="mermaid-block"
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  )
}

/** The diagram with a hover Expand button; a plain click on it expands too. */
function Expandable({ svg }: { svg: string }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<RenderedDiagram | null>(null)
  const expand = () => {
    const drawn = ref.current?.querySelector<SVGSVGElement>('.mermaid-block > svg')
    if (drawn) {
      setOpen(standaloneMermaidSvg(drawn))
    }
  }
  return (
    <div
      ref={ref}
      className="group/diagram relative cursor-zoom-in"
      onClick={() => {
        // Dragging across labels selects text; only a plain click expands.
        if (window.getSelection()?.isCollapsed !== false) {
          expand()
        }
      }}
    >
      <Drawn svg={svg} />
      <button
        type="button"
        aria-label={t('diagrams.expand')}
        title={t('diagrams.expand')}
        onClick={(event) => {
          event.stopPropagation()
          expand()
        }}
        className="absolute top-0 right-0 flex size-6 items-center justify-center rounded-md bg-background/80 text-muted-foreground opacity-0 transition-opacity group-hover/diagram:opacity-100 hover:bg-accent-soft hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
      >
        <Maximize2 className="size-3.5" />
      </button>
      {open ? <DiagramDialog diagram={open} onClose={() => setOpen(null)} /> : null}
    </div>
  )
}
