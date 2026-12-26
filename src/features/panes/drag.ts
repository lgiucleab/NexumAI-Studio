/**
 * Drag and drop of pane contents: sidebar rows and tabs carry a `PaneContent`
 * as JSON under Nexum's own MIME type; tab groups accept it. A Files-tool row
 * also carries its file, which a terminal takes as a path.
 */
import type { DragEvent } from 'react'
import type { GitTarget } from '../../lib/api'
import type { PaneContent } from '../../stores/layout'

export const PANE_MIME = 'application/x-nexum-pane'
export const FILE_MIME = 'application/x-nexum-file'

/** A project file being dragged. */
export type DraggedFile = { target: GitTarget; path: string }

/** A file target from untrusted JSON, or null. */
function targetOf(t: unknown): GitTarget | null {
  const o = (typeof t === 'object' && t ? t : {}) as Record<string, unknown>
  if (typeof o.sessionId === 'string') {
    return { sessionId: o.sessionId }
  }
  return typeof o.projectId === 'string' ? { projectId: o.projectId } : null
}

/**
 * Starts dragging a Files-tool row: a preview tab for groups (not a folder), the path for terminals
 * and the tool's own folders.
 */
export function dragFile(e: DragEvent, file: DraggedFile, folder = false) {
  if (!folder) {
    dragContent(e, { kind: 'preview', id: crypto.randomUUID(), ...file })
  }
  e.dataTransfer.setData(FILE_MIME, JSON.stringify(file))
  e.dataTransfer.effectAllowed = 'copyMove'
}

/** The dragged project file, or undefined. */
export function droppedFile(e: DragEvent): DraggedFile | undefined {
  if (!Array.from(e.dataTransfer.types).includes(FILE_MIME)) {
    return undefined
  }
  try {
    const f = JSON.parse(e.dataTransfer.getData(FILE_MIME)) as Record<string, unknown>
    const target = targetOf(f.target)
    return target && typeof f.path === 'string' ? { target, path: f.path } : undefined
  } catch {
    return undefined
  }
}

/** Starts dragging `content`. */
export function dragContent(e: DragEvent, content: PaneContent) {
  e.dataTransfer.setData(PANE_MIME, JSON.stringify(content))
  e.dataTransfer.effectAllowed = 'move'
}

/** Whether the drag carries pane content (data is unreadable until the drop). */
export function isPaneDrag(e: DragEvent): boolean {
  return Array.from(e.dataTransfer.types).includes(PANE_MIME)
}

/** The dropped content, or undefined when the drop is not a valid pane content. */
export function droppedContent(e: DragEvent): PaneContent | undefined {
  if (!isPaneDrag(e)) {
    return undefined
  }
  try {
    const c = JSON.parse(e.dataTransfer.getData(PANE_MIME)) as Record<string, unknown>
    // Any page could set this type: accept only the shapes Nexum makes.
    if (
      c.kind === 'session' &&
      typeof c.id === 'string' &&
      (c.view === 'chat' || c.view === 'cli')
    ) {
      return { kind: 'session', id: c.id, view: c.view }
    }
    if (
      (c.kind === 'terminal' || c.kind === 'command' || c.kind === 'creating') &&
      typeof c.id === 'string'
    ) {
      return { kind: c.kind, id: c.id }
    }
    if (c.kind === 'draft' && typeof c.projectId === 'string') {
      return { kind: 'draft', projectId: c.projectId }
    }
    const target = targetOf(c.target)
    if (
      c.kind === 'browser' &&
      typeof c.id === 'string' &&
      (c.url === null || typeof c.url === 'string')
    ) {
      return {
        kind: 'browser',
        id: c.id,
        url: c.url,
        title: typeof c.title === 'string' ? c.title : null,
        ...(typeof c.profile === 'string' && { profile: c.profile }),
        ...(target && { target })
      }
    }
    if (c.kind === 'graph' && typeof c.id === 'string' && target) {
      return { kind: 'graph', id: c.id, target }
    }
    if (c.kind === 'pr' && typeof c.id === 'string' && typeof c.number === 'number' && target) {
      return { kind: 'pr', id: c.id, target, number: c.number }
    }
    if (c.kind === 'preview' && typeof c.id === 'string' && typeof c.path === 'string' && target) {
      return {
        kind: 'preview',
        id: c.id,
        target,
        path: c.path,
        ...(c.markdown === true && { markdown: true })
      }
    }
  } catch {
    // Not JSON: not ours.
  }
  return undefined
}
