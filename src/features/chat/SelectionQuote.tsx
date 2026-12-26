/**
 * The "Add to chat" button beside a selection in a Markdown preview (Phase 4 §6.2.8).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { MessageSquareQuote } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'

/** The button's room above a selection (px); less, and it goes under it. */
const ROOM = 40

/** Props: what can be selected, and what gets the selected text. */
type Props = { children: ReactNode; onAdd: (text: string) => void }

/** Draws `children` and, over them, the button while some of their text is selected. */
export function SelectionQuote({ children, onAdd }: Props) {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null)

  useEffect(() => {
    let down = false
    /** Places the button by the selection, or takes it away. */
    const place = () => {
      const box = root.current
      const sel = document.getSelection()
      const text = sel?.toString().trim()
      if (down || !box || !sel || !text || sel.rangeCount === 0) {
        return setAt(null)
      }
      const range = sel.getRangeAt(0)
      if (!box.contains(range.commonAncestorContainer)) {
        return setAt(null)
      }
      const r = range.getBoundingClientRect()
      const b = box.getBoundingClientRect()
      const above = r.top - b.top - ROOM
      setAt({
        x: Math.min(Math.max(r.left + r.width / 2 - b.left, 60), b.width - 60),
        y: above > 0 ? above : Math.min(r.bottom - b.top + 6, b.height - ROOM),
        text
      })
    }
    // Shown once the drag ends, so it never sits under the pointer.
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest('[data-add-to-chat]'))) {
        down = true
        setAt(null)
      }
    }
    const onUp = () => {
      down = false
      place()
    }
    const gone = () => setAt(null)
    const box = root.current
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('pointerup', onUp)
    document.addEventListener('selectionchange', place)
    // The scrollers are inside, so their scroll events are caught on the way down.
    box?.addEventListener('scroll', gone, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('pointerup', onUp)
      document.removeEventListener('selectionchange', place)
      box?.removeEventListener('scroll', gone, true)
    }
  }, [])

  return (
    <div ref={root} className="relative h-full min-h-0 select-text">
      {children}
      {at && (
        <Button
          data-add-to-chat=""
          size="xs"
          variant="secondary"
          className="absolute z-20 -translate-x-1/2 border border-border shadow-lg"
          style={{ left: at.x, top: at.y }}
          // Pressing it must not clear the selection, which would take the button away.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onAdd(at.text)
            setAt(null)
          }}
        >
          <MessageSquareQuote aria-hidden />
          {t('chat.quote.add')}
        </Button>
      )}
    </div>
  )
}
