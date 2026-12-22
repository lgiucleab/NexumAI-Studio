/**
 * Notes on a picture before it is sent (Phase 4 §6.2.9): numbered pins and boxes, each with a note.
 * "Add to message" gives back the marked picture and the notes as text. A video is paused first,
 * and the frame it shows is the picture.
 */
import { MapPin, Square, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import { cn } from '../../lib/cn'
import { boxOf, frameOf, markedPicture, notesText, type Mark } from './annotate'

/** Drags shorter than this (of the picture's size) are a click: a pin. */
const MIN_BOX = 0.01
/** How far an arrow key moves a mark. */
const STEP = 0.01

/** Props: what to annotate (`url` is an object URL the caller frees), and what gets the result. */
type Props = {
  source: { name: string; url: string; video: boolean }
  /** Takes the marked picture and the notes; resolves when both are in the composer. */
  onAdd: (picture: File, notes: string) => Promise<void>
  onClose: () => void
}

/** The dialog. */
export function AnnotateDialog({ source, onAdd, onClose }: Props) {
  const { t } = useTranslation()
  // A video's chosen frame, and the second it is at.
  const [frame, setFrame] = useState<{ url: string; at: number } | null>(null)
  const [marks, setMarks] = useState<Mark[]>([])
  const [tool, setTool] = useState<'pin' | 'box'>('pin')
  const [drag, setDrag] = useState<Omit<Mark, 'id' | 'note'> | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const nextId = useRef(1)
  const frameUrl = frame?.url
  useEffect(() => () => void (frameUrl && URL.revokeObjectURL(frameUrl)), [frameUrl])
  const shown = source.video ? frameUrl : source.url

  /** Adds a mark; its note field takes the focus. */
  const add = (at: Omit<Mark, 'id' | 'note'>) =>
    setMarks((m) => [...m, { ...at, id: nextId.current++, note: '' }])
  /** Changes one mark. */
  const change = (id: number, to: Partial<Mark>) =>
    setMarks((all) => all.map((m) => (m.id === id ? { ...m, ...to } : m)))
  /** Takes one mark away; the later ones move up a number. */
  const remove = (id: number) => setMarks((all) => all.filter((m) => m.id !== id))
  /** Where the pointer is, as fractions of the picture. */
  const at = (e: React.PointerEvent) => {
    const b = picture.current!.getBoundingClientRect()
    return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }
  }

  /** Runs one step that can fail; a failure shows under the picture. */
  async function run(step: () => Promise<void>) {
    setBusy(true)
    setFailed(false)
    try {
      await step()
    } catch {
      setFailed(true)
    }
    setBusy(false)
  }
  /** Takes the frame the video shows now. */
  const take = () =>
    run(async () => {
      const el = video.current!
      el.pause()
      setFrame({ url: await frameOf(el), at: el.currentTime })
    })
  /** Hands over the marked picture and its notes. */
  const done = () =>
    run(async () => {
      const file = await markedPicture(shown!, source.name, marks)
      const s = Math.floor(frame?.at ?? 0)
      const clock = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
      const on = frame ? `the frame at ${clock} of \`${source.name}\`` : `\`${file.name}\``
      await onAdd(file, notesText(on, marks))
      onClose()
    })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92vh] w-auto max-w-[min(94vw,1100px)] min-w-[min(94vw,480px)] flex-col sm:max-w-[min(94vw,1100px)]">
        <DialogTitle>{t('chat.annotate.title')}</DialogTitle>
        <DialogDescription>
          {t(shown ? 'chat.annotate.hint' : 'chat.annotate.videoHint')}
        </DialogDescription>
        <div className="flex min-h-0 justify-center">
          {shown ? (
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex -- the picture itself is where marks are put; Enter adds one from the keyboard
            <div
              ref={picture}
              role="group"
              tabIndex={0}
              aria-label={source.name}
              className="relative w-fit cursor-crosshair touch-none self-start rounded-md outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.target === e.currentTarget) {
                  e.preventDefault()
                  add(
                    tool === 'pin'
                      ? { x: 0.5, y: 0.5, w: 0, h: 0 }
                      : { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }
                  )
                }
              }}
              onPointerDown={(e) => {
                if (e.button === 0 && !(e.target as Element).closest('[data-mark]')) {
                  e.currentTarget.setPointerCapture(e.pointerId)
                  start.current = at(e)
                }
              }}
              onPointerMove={(e) => {
                if (start.current && tool === 'box') {
                  const p = at(e)
                  setDrag(boxOf(start.current.x, start.current.y, p.x, p.y))
                }
              }}
              onPointerCancel={() => {
                start.current = null
                setDrag(null)
              }}
              onPointerUp={(e) => {
                const from = start.current
                start.current = null
                setDrag(null)
                if (!from) {
                  return
                }
                const p = at(e)
                const b = boxOf(from.x, from.y, p.x, p.y)
                add(
                  tool === 'box' && b.w > MIN_BOX && b.h > MIN_BOX
                    ? b
                    : { ...boxOf(from.x, from.y, from.x, from.y) }
                )
              }}
            >
              <img
                src={shown}
                alt=""
                draggable={false}
                onError={() => setFailed(true)}
                className="block max-h-[56vh] max-w-full rounded-md"
              />
              {[...marks, ...(drag ? [{ ...drag, id: 0, note: '' }] : [])].map((m, i) => (
                <div
                  key={m.id}
                  className="pointer-events-none absolute"
                  style={{
                    left: `${m.x * 100}%`,
                    top: `${m.y * 100}%`,
                    width: `${m.w * 100}%`,
                    height: `${m.h * 100}%`
                  }}
                >
                  {m.w > 0 && (
                    <span className="absolute inset-0 rounded-[3px] border-2 border-theme-accent shadow-[0_0_0_1px_#000]" />
                  )}
                  <button
                    type="button"
                    data-mark=""
                    aria-label={t('chat.annotate.mark', { n: i + 1 })}
                    onKeyDown={(e) => {
                      const by = {
                        ArrowLeft: [-STEP, 0],
                        ArrowRight: [STEP, 0],
                        ArrowUp: [0, -STEP],
                        ArrowDown: [0, STEP]
                      }[e.key]
                      if (by) {
                        e.preventDefault()
                        change(m.id, {
                          x: Math.min(1 - m.w, Math.max(0, m.x + by[0])),
                          y: Math.min(1 - m.h, Math.max(0, m.y + by[1]))
                        })
                      } else if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault()
                        remove(m.id)
                        picture.current?.focus()
                      }
                    }}
                    className="pointer-events-auto absolute -top-2.5 -left-2.5 grid size-5 place-items-center rounded-full bg-theme-accent-fill text-[11px] font-bold text-theme-accent-foreground shadow-[0_0_0_1px_#000] outline-none focus-visible:ring-2 focus-visible:ring-foreground"
                  >
                    {i + 1}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            // oxlint-disable-next-line jsx-a11y/media-has-caption -- the user's own recording
            <video
              ref={video}
              src={source.url}
              controls
              playsInline
              onError={() => setFailed(true)}
              className="max-h-[60vh] max-w-full rounded-md"
            />
          )}
        </div>
        {failed && (
          <p role="alert" className="text-[13px] text-red">
            {t(shown ? 'chat.annotate.failed' : 'chat.annotate.videoFailed')}
          </p>
        )}
        {marks.length > 0 && (
          <ol className="flex max-h-[22vh] min-h-0 flex-col gap-1.5 overflow-y-auto p-0.5">
            {marks.map((m, i) => (
              <li key={m.id} className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="grid size-5 flex-none place-items-center rounded-full bg-theme-accent-fill text-[11px] font-bold text-theme-accent-foreground"
                >
                  {i + 1}
                </span>
                <input
                  // The mark was just put there: what comes next is its note.
                  autoFocus
                  value={m.note}
                  onChange={(e) => change(m.id, { note: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault()
                      picture.current?.focus()
                    }
                  }}
                  placeholder={t('chat.annotate.note')}
                  aria-label={t('chat.annotate.noteFor', { n: i + 1 })}
                  className="h-8 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2.5 text-[13.5px] outline-none placeholder:text-faint focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="button"
                  aria-label={t('chat.annotate.remove', { n: i + 1 })}
                  onClick={() => remove(m.id)}
                  className="grid size-7 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ol>
        )}
        <DialogFooter className="items-center sm:justify-start">
          {shown ? (
            <>
              {(['pin', 'box'] as const).map((k) => (
                <Button
                  key={k}
                  size="sm"
                  variant="ghost"
                  aria-pressed={tool === k}
                  className={cn(tool === k && 'bg-default text-foreground')}
                  onClick={() => setTool(k)}
                >
                  {k === 'pin' ? <MapPin aria-hidden /> : <Square aria-hidden />}
                  {t(`chat.annotate.${k}`)}
                </Button>
              ))}
              {frame && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setFrame(null)
                    setMarks([])
                  }}
                >
                  {t('chat.annotate.otherFrame')}
                </Button>
              )}
              <Button
                size="sm"
                className="sm:ml-auto"
                disabled={marks.length === 0 || busy}
                onClick={() => void done()}
              >
                {t('chat.annotate.add')}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              className="sm:ml-auto"
              disabled={busy || failed}
              onClick={() => void take()}
            >
              {t('chat.annotate.take')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
