/**
 * Reordering the right panel's tabs by dragging (spec step 2.7), as Orca does it: the tabs stay
 * anchored, a small chip follows the pointer, and a bar on the target tab's edge marks where the
 * dragged one lands. Space lifts, the arrow keys move, Space drops, Escape cancels.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  DndContext,
  DragOverlay,
  closestCenter,
  useDndContext,
  type DragEndEvent
} from '@dnd-kit/core'
import { SortableContext, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import {
  dropSide,
  noOverlayTransition,
  useDragAccessibility,
  useDragSensors,
  type DragLabel
} from '../../lib/dnd'
import { useApp } from '../../stores/app'
import type { PanelTab } from '../../stores/tabs'

/** Tabs never shift while dragging: the bar shows where the dragged one lands. */
const NO_SHIFT = () => null

/** Above the panel and its webview, like Orca's tab preview. */
const PREVIEW_Z = 999

/** The drag context around the active project's tab strip; `chip` draws the dragged tab's preview. */
export function TabDragArea({
  tabs,
  chip,
  children
}: {
  tabs: PanelTab[]
  chip: (tab: PanelTab) => ReactNode
  children: ReactNode
}) {
  const sensors = useDragSensors()
  const accessibility = useDragAccessibility()
  /** Moves the dragged tab to the target's place. */
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const to = tabs.findIndex((tab) => tab.id === over?.id)
    if (to !== -1 && active.id !== over?.id) {
      useApp.getState().movePanelTab(String(active.id), to)
    }
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={accessibility}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={tabs.map((tab) => tab.id)} strategy={horizontalListSortingStrategy}>
        {children}
      </SortableContext>
      <TabDragPreview tabs={tabs} chip={chip} />
    </DndContext>
  )
}

/**
 * A tab's sortable hooks: `handle` holds the ref and attributes for the tab element, `listeners`
 * its pointer and keyboard handlers (the tab merges them with its own), `dragging` dims it while
 * its chip is out, and `side` is where the insertion bar goes when it is the target.
 */
export function useTabDrag(tab: PanelTab, label: string) {
  const { t } = useTranslation()
  const data: DragLabel = { label }
  const { setNodeRef, attributes, listeners, isDragging, isOver, index, activeIndex } = useSortable(
    {
      id: tab.id,
      data,
      strategy: NO_SHIFT,
      attributes: { roleDescription: t('dnd.sortable') }
    }
  )
  return {
    handle: { ref: setNodeRef, ...attributes },
    listeners: (listeners ?? {}) as Partial<
      Record<'onKeyDown' | 'onMouseDown' | 'onTouchStart', (e: unknown) => void>
    >,
    dragging: isDragging,
    side: isOver ? dropSide(activeIndex, index) : null
  }
}

/** The insertion bar on a target tab's edge. */
export function InsertionBar({ side }: { side: 'before' | 'after' | null }) {
  if (!side) {
    return null
  }
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute inset-y-1 w-0.5 rounded-full bg-foreground ${
        side === 'before' ? '-left-px' : '-right-px'
      }`}
    />
  )
}

/** The chip that follows the pointer, drawn above everything in a portal. */
function TabDragPreview({ tabs, chip }: { tabs: PanelTab[]; chip: (tab: PanelTab) => ReactNode }) {
  const { active } = useDndContext()
  const dragged = tabs.find((tab) => tab.id === active?.id)
  return createPortal(
    <DragOverlay dropAnimation={null} transition={noOverlayTransition} zIndex={PREVIEW_Z}>
      {dragged ? (
        <div
          aria-hidden
          className="pointer-events-none flex h-[26px] w-fit max-w-[180px] items-center gap-1.5 rounded-md border border-border bg-overlay px-2 text-[12px] text-foreground shadow-lg"
        >
          {chip(dragged)}
        </div>
      ) : null}
    </DragOverlay>,
    document.body
  )
}
