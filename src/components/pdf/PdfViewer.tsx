/**
 * A PDF drawn by pdf.js: its pages on a grey canvas, a bar with zoom and Find, and Ctrl/Cmd+F.
 * pdf.js, its worker, cMaps, fonts and wasm all ship inside the app. No form filling.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { FileWarning, RotateCcw, Search, ZoomIn, ZoomOut } from 'lucide-react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
  EventBus,
  PDFFindController,
  PDFLinkService,
  PDFViewer
} from 'pdfjs-dist/web/pdf_viewer.mjs'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { pressed } from '../../lib/keyboard/shortcuts'
import { PdfFind } from './PdfFind'
import { addPdfViewerCss } from './pdf-viewer-css'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
addPdfViewerCss()

const MIN_SCALE = 0.25
const MAX_SCALE = 5
const SCALE_STEP = 1.25

/** `bytes` drawn as a PDF named `name`. */
export default function PdfViewer({ name, bytes }: { name: string; bytes: Uint8Array }) {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const pages = useRef<HTMLDivElement>(null)
  const viewer = useRef<PDFViewer | null>(null)
  const bus = useRef<EventBus | null>(null)
  const [scale, setScale] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [findOpen, setFindOpen] = useState(false)

  useEffect(() => {
    const scroller = container.current
    const viewerDiv = pages.current
    if (!scroller || !viewerDiv) {
      return
    }
    const eventBus = new EventBus()
    // External links open in the system browser through the webview's own handling, never here.
    const linkService = new PDFLinkService({
      eventBus,
      externalLinkTarget: 2,
      externalLinkRel: 'noopener noreferrer nofollow'
    })
    const findController = new PDFFindController({ linkService, eventBus })
    const view = new PDFViewer({
      container: scroller,
      viewer: viewerDiv,
      eventBus,
      linkService,
      findController,
      textLayerMode: 1,
      removePageBorders: true
    })
    linkService.setViewer(view)
    bus.current = eventBus
    viewer.current = view
    eventBus.on('scalechanging', (e: { scale: number }) => setScale(e.scale))
    eventBus.on('pagesinit', () => {
      view.currentScaleValue = 'page-width'
    })
    const base = document.baseURI
    // pdf.js moves the buffer to its worker; this keeps the caller's copy.
    const task = pdfjs.getDocument({
      data: bytes.slice(),
      enableHWA: true,
      cMapUrl: new URL('cmaps/', base).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('standard_fonts/', base).href,
      wasmUrl: new URL('wasm/', base).href
    })
    setError(null)
    let live = true
    task.promise.then(
      (doc) => {
        if (!live) {
          return
        }
        view.setDocument(doc)
        linkService.setDocument(doc)
      },
      (e: unknown) =>
        live &&
        setError(e instanceof Error && e.name === 'PasswordException' ? 'password' : 'failed')
    )
    return () => {
      // A load this cleanup destroys rejects ("Loading aborted"); that is not the next load's error.
      live = false
      bus.current = null
      viewer.current = null
      view.cleanup()
      void task.destroy()
    }
  }, [bytes])

  // Ctrl/Cmd+F inside the viewer opens Find rather than the webview's own search.
  useEffect(() => {
    const el = root.current
    const onKey = (e: KeyboardEvent) => {
      if (pressed('find', e)) {
        e.preventDefault()
        setFindOpen(true)
      }
    }
    el?.addEventListener('keydown', onKey)
    return () => el?.removeEventListener('keydown', onKey)
  }, [])

  /** One zoom step in or out, within MIN_SCALE..MAX_SCALE. */
  const zoom = (factor: number) => {
    const view = viewer.current
    if (view) {
      view.currentScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, view.currentScale * factor))
    }
  }
  const closeFind = () => {
    bus.current?.dispatch('findbarclose', { source: null })
    setFindOpen(false)
  }
  const button =
    'grid size-6 flex-none place-items-center rounded hover:bg-accent-soft hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent'

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      <div className="relative flex flex-1 flex-col overflow-hidden">
        <PdfFind open={findOpen} onClose={closeFind} bus={bus} />
        {/* pdf.js lays pages out absolutely and expects its own CSS, not Tailwind's reset. */}
        <div style={{ all: 'revert' }}>
          <div
            ref={container}
            // Focusable so PageUp/PageDown scroll it.
            tabIndex={0}
            className="absolute inset-0 overflow-auto bg-[#e4e4e7] outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus [:root:not([data-theme='light'])_&]:bg-[#18181b]"
          >
            <div ref={pages} className="pdfViewer" />
          </div>
        </div>
        {error && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background p-8 text-sm text-muted-foreground"
          >
            <FileWarning size={40} />
            <div>{t(`pdf.${error}`)}</div>
            <div className="max-w-md text-center text-xs break-all">{name}</div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-4 border-t px-4 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={button}
            aria-label={t('pdf.zoomOut')}
            title={t('pdf.zoomOut')}
            disabled={scale <= MIN_SCALE}
            onClick={() => zoom(1 / SCALE_STEP)}
          >
            <ZoomOut size={14} />
          </button>
          <button
            type="button"
            className={button}
            aria-label={t('pdf.fit')}
            title={t('pdf.fit')}
            onClick={() => viewer.current && (viewer.current.currentScaleValue = 'page-width')}
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className={button}
            aria-label={t('pdf.zoomIn')}
            title={t('pdf.zoomIn')}
            disabled={scale >= MAX_SCALE}
            onClick={() => zoom(SCALE_STEP)}
          >
            <ZoomIn size={14} />
          </button>
          <span data-testid="pdf-zoom" className="ml-1 tabular-nums">
            {t('pdf.zoom', { pct: Math.round(scale * 100) })}
          </span>
        </div>
        <button
          type="button"
          className={button}
          aria-label={t('pdf.find')}
          title={t('pdf.find')}
          onClick={() => setFindOpen(true)}
        >
          <Search size={14} />
        </button>
        <span className="min-w-0 flex-1 truncate" title={name}>
          {name}
        </span>
        <span>{t('pdf.preview')}</span>
      </div>
    </div>
  )
}
