/**
 * Reordering projects in the sidebar by dragging their headers (spec step 2.7), as Orca does it:
 * the rows stay put, a copy of the header follows the pointer with a thin ring, and a swap badge
 * sits on the project it will trade places with. The order is saved and synced.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import {
  DndContext,
  DragOverlay,
  closestCenter,
  useDndContext,
  type DragEndEvent
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ArrowDownUpIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ChevronIcon } from '../../components/icons'
import type { Project } from '../../lib/api'
import {
  noOverlayTransition,
  useDragAccessibility,
  useDragSensors,
  verticalInViewport,
  type DragLabel
} from '../../lib/dnd'
import { useApp } from '../../stores/app'

/** Above the sidebar and its menus, like Orca's header preview. */
const PREVIEW_Z = 999

/** Rows never shift while dragging: the badge shows the swap instead. */
const NO_SHIFT = () => null

/** The drag context around the project list; `enabled` is off while searching (a filtered list). */
export function ProjectDragArea({
  projects,
  enabled,
  children
}: {
  projects: Project[]
  enabled: boolean
  children: ReactNode
}) {
  const sensors = useDragSensors()
  const accessibility = useDragAccessibility()
  /** Moves the dragged project to the target's place. */
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const to = projects.findIndex((p) => p.id === over?.id)
    if (to !== -1 && active.id !== over?.id) {
      void useApp.getState().moveProject(String(active.id), to)
    }
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalInViewport]}
      accessibility={accessibility}
      onDragEnd={onDragEnd}
    >
      <SortableContext
        items={projects.map((p) => p.id)}
        strategy={verticalListSortingStrategy}
        disabled={!enabled}
      >
        {children}
      </SortableContext>
      <ProjectDragPreview projects={projects} />
    </DndContext>
  )
}

/**
 * A project's sortable hooks: `handle` goes on the header button, which is both what is dragged
 * (pointer and keyboard) and where others drop, as in Orca; `dragging` dims the group while its
 * copy is lifted. Headers only, so the lifted copy is header-sized and the arrow keys step from
 * header to header however many chats a project shows.
 */
export function useProjectDrag(project: Project) {
  const data: DragLabel = { label: project.name }
  const { t } = useTranslation()
  const { setNodeRef, attributes, listeners, isDragging } = useSortable({
    id: project.id,
    data,
    strategy: NO_SHIFT,
    attributes: { roleDescription: t('dnd.sortable') }
  })
  return {
    handle: { ref: setNodeRef, ...attributes, ...listeners },
    dragging: isDragging
  }
}

/** The lifted header copy and the swap badge, drawn above everything in a portal. */
function ProjectDragPreview({ projects }: { projects: Project[] }) {
  const { active, over } = useDndContext()
  const dragged = projects.find((p) => p.id === active?.id)
  const target = active && over && active.id !== over.id ? over.rect : null
  return createPortal(
    <>
      <DragOverlay
        dropAnimation={null}
        transition={noOverlayTransition}
        zIndex={PREVIEW_Z}
        className="pointer-events-none rounded-md bg-background-secondary shadow-xs ring-1 ring-border"
      >
        {dragged ? (
          <div aria-hidden className="flex items-center gap-1 px-3.5 py-1.5 font-semibold">
            <ChevronIcon className="rotate-90 text-faint" />
            <span className="truncate">{dragged.name}</span>
          </div>
        ) : null}
      </DragOverlay>
      {target ? (
        <span
          aria-hidden
          className="pointer-events-none fixed grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-background-secondary text-foreground ring-1 ring-border-secondary"
          style={{ left: (target.left + target.right) / 2, top: target.top, zIndex: PREVIEW_Z + 1 }}
        >
          <ArrowDownUpIcon className="size-3" />
        </span>
      ) : null}
    </>,
    document.body
  )
}
