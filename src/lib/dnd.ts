/**
 * Shared drag-and-drop setup on @dnd-kit (spec step 2.7): the sensors every sortable list uses,
 * the screen-reader messages in the user's language, and where a dragged item will land.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  KeyboardCode,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Active,
  type Announcements,
  type Modifier,
  type Over,
  type ScreenReaderInstructions
} from '@dnd-kit/core'
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

/** A drag starts after 4 px of mouse movement, so a plain click still clicks (Orca's value). */
const MOUSE = { activationConstraint: { distance: 4 } }
/** On touch, a short press starts a drag, so a swipe still scrolls (Orca's value). */
const TOUCH = { activationConstraint: { delay: 200, tolerance: 6 } }
/**
 * Space lifts and drops, Escape cancels. Enter is left to the item itself (it opens or folds it),
 * since every draggable item here is also a button or a tab.
 */
const KEYS = {
  coordinateGetter: sortableKeyboardCoordinates,
  keyboardCodes: {
    start: [KeyboardCode.Space],
    cancel: [KeyboardCode.Esc],
    end: [KeyboardCode.Space]
  }
}

/** Mouse, touch and keyboard sensors for a sortable list. */
export function useDragSensors() {
  return useSensors(
    useSensor(MouseSensor, MOUSE),
    useSensor(TouchSensor, TOUCH),
    useSensor(KeyboardSensor, KEYS)
  )
}

/** Data a sortable item carries: the name screen readers say. */
export type DragLabel = { label: string }

/** The item's name, from its sortable data. */
const nameOf = (item: Active | Over | null) =>
  (item?.data.current as Partial<DragLabel> | undefined)?.label ?? ''

/** The item's 1-based place and the list's length, from dnd-kit's sortable data. */
function placeOf(item: Over | null) {
  const sortable = (
    item?.data.current as { sortable?: { index: number; items: unknown[] } } | undefined
  )?.sortable
  return sortable ? { position: sortable.index + 1, count: sortable.items.length } : null
}

/** dnd-kit's `accessibility` prop: instructions and announcements in the user's language. */
export function useDragAccessibility(): {
  screenReaderInstructions: ScreenReaderInstructions
  announcements: Announcements
} {
  const { t } = useTranslation()
  return useMemo(
    () => ({
      screenReaderInstructions: { draggable: t('dnd.instructions') },
      announcements: {
        onDragStart: ({ active }) => t('dnd.start', { name: nameOf(active) }),
        onDragOver: ({ active, over }) => {
          const place = placeOf(over)
          return place
            ? t('dnd.over', { name: nameOf(active), ...place })
            : t('dnd.away', { name: nameOf(active) })
        },
        onDragEnd: ({ active, over }) => {
          const place = placeOf(over)
          return place
            ? t('dnd.end', { name: nameOf(active), ...place })
            : t('dnd.cancel', { name: nameOf(active) })
        },
        onDragCancel: ({ active }) => t('dnd.cancel', { name: nameOf(active) })
      }
    }),
    [t]
  )
}

/**
 * Where a drop puts the dragged item: before the target when it moves up or left, after it when
 * it moves down or right (what `arrayMove(from, to)` does). Lists draw their marker from this,
 * so the marker always matches the result, with the mouse or the keyboard.
 */
export function dropSide(from: number, to: number): 'before' | 'after' | null {
  if (from < 0 || to < 0 || from === to) {
    return null
  }
  return to < from ? 'before' : 'after'
}

/** Keeps a vertical drag preview on the y axis and inside its scroll viewport (Orca's modifier). */
export const verticalInViewport: Modifier = ({
  draggingNodeRect,
  scrollableAncestorRects: [viewport],
  transform
}) => ({
  ...transform,
  x: 0,
  y:
    draggingNodeRect && viewport
      ? Math.max(
          viewport.top - draggingNodeRect.top,
          Math.min(transform.y, viewport.bottom - draggingNodeRect.bottom)
        )
      : transform.y
})

/** Keeps a horizontal drag preview on the x axis. */
export const horizontalOnly: Modifier = ({ transform }) => ({ ...transform, y: 0 })

/**
 * A DragOverlay `transition` with none: dnd-kit eases a keyboard move over 250 ms and measures
 * the overlay mid-animation, so a quick Space after an arrow dropped the item back in its old
 * place. The overlay jumps instead.
 */
export const noOverlayTransition = () => undefined
