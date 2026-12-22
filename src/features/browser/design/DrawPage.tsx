/**
 * Draw: a picture of the page in the page's place, to mark up with a pen, arrows, boxes and text.
 * What is drawn goes to the agent as part of the picture.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  MoveUpRightIcon,
  PencilIcon,
  SquareIcon,
  TypeIcon,
  Undo2Icon,
  type LucideIcon
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '../../../components/ui/toggle-group'
import { modHeld } from '../../../lib/platform'
import { paint, TOOLS, type Point, type Shape, type Tool } from './picture'
import { change, designOf, useDesignOf } from './store'

const ICONS: Record<Tool, LucideIcon> = {
  pen: PencilIcon,
  arrow: MoveUpRightIcon,
  box: SquareIcon,
  text: TypeIcon
}

/** The picture of tab `tab`'s page and its tools. */
export function DrawPage({ tab }: { tab: string }) {
  const { t } = useTranslation()
  const drawing = useDesignOf(tab).drawing
  const [tool, setTool] = useState<Tool>('pen')
  /** What is being drawn right now. */
  const [live, setLive] = useState<Shape | null>(null)
  /** Where a text is being typed. */
  const [typing, setTyping] = useState<Point | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState<ImageBitmap | null>(null)
  const png = drawing?.png
  const shapes = drawing?.shapes

  useEffect(() => {
    let gone = false
    if (png) {
      void createImageBitmap(png).then((i) => !gone && setImage(i))
    }
    return () => {
      gone = true
    }
  }, [png])
  useEffect(() => {
    const c = canvas.current?.getContext('2d')
    if (c && image) {
      c.drawImage(image, 0, 0)
      paint(c, [...(shapes ?? []), ...(live ? [live] : [])])
    }
  }, [image, shapes, live])

  /** Changes what is drawn. */
  const draw = useCallback(
    (to: (shapes: Shape[]) => Shape[]) => {
      const now = designOf(tab).drawing
      if (now) {
        change(tab, { drawing: { ...now, shapes: to(now.shapes) } })
      }
    },
    [tab]
  )
  const undo = useCallback(() => draw((all) => all.slice(0, -1)), [draw])
  /** Where the pointer is, as fractions of the picture. */
  const at = (e: React.PointerEvent): Point => {
    const b = e.currentTarget.getBoundingClientRect()
    return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }
  }
  /** Keeps a typed text. */
  function typed(text: string) {
    if (typing && text.trim()) {
      draw((all) => [...all, { tool: 'text', points: [typing], text: text.trim() }])
    }
    setTyping(null)
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- only catches ⌘Z from the controls inside
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        if (e.key === 'z' && modHeld(e) && !typing) {
          e.preventDefault()
          undo()
        }
      }}
    >
      <div className="flex items-center gap-2 px-2 py-1">
        <ToggleGroup
          type="single"
          variant="segmented-card"
          className="flex w-fit flex-none bg-panel-field"
          aria-label={t('browser.design.tool')}
          value={tool}
          onValueChange={(v) => v && setTool(v as Tool)}
        >
          {TOOLS.map((k) => {
            const Icon = ICONS[k]
            return (
              <ToggleGroupItem key={k} value={k} className="gap-1.5 text-[12.5px]">
                <Icon aria-hidden className="size-3.5" />
                {t(`browser.design.${k}`)}
              </ToggleGroupItem>
            )
          })}
        </ToggleGroup>
        <Button size="xs" variant="ghost" disabled={!shapes?.length} onClick={undo}>
          <Undo2Icon aria-hidden />
          {t('browser.design.undo')}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 items-start justify-center overflow-hidden">
        {image && (
          <div className="relative max-h-full max-w-full">
            <canvas
              ref={canvas}
              width={image.width}
              height={image.height}
              aria-label={t('browser.design.picture')}
              className="block max-h-full max-w-full cursor-crosshair touch-none"
              onPointerDown={(e) => {
                if (e.button !== 0) {
                  return
                }
                const p = at(e)
                if (tool === 'text') {
                  // Keeps the focus for the field that opens.
                  e.preventDefault()
                  setTyping(p)
                } else {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  setLive({ tool, points: [p] })
                }
              }}
              onPointerMove={(e) => {
                const p = at(e)
                setLive(
                  (s) =>
                    s && { ...s, points: s.tool === 'pen' ? [...s.points, p] : [s.points[0], p] }
                )
              }}
              onPointerCancel={() => setLive(null)}
              onPointerUp={() => {
                // A click without a move draws nothing.
                if (live && live.points.length > 1) {
                  draw((all) => [...all, live])
                }
                setLive(null)
              }}
            />
            {typing && (
              <input
                autoFocus
                aria-label={t('browser.design.text')}
                maxLength={120}
                style={{ left: `${typing.x * 100}%`, top: `${typing.y * 100}%` }}
                className="absolute w-48 rounded border border-input bg-background px-1.5 py-0.5 text-[13px] text-foreground outline-none"
                onBlur={(e) => typed(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation()
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    typed(e.currentTarget.value)
                  } else if (e.key === 'Escape') {
                    setTyping(null)
                  }
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
