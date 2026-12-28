/** Search in drawn diffs: how the hits look, and where a line of the patch was drawn. */
import type { DiffLine } from '../../lib/api'

/** The names of the two CSS highlights: every hit, and the one it stands on. */
export const HITS = 'diff-find'
export const HIT = 'diff-find-active'

/** Their look, for the diff's shadow root (the page's own style doesn't reach in there). */
export const FIND_CSS = `::highlight(${HITS}){background-color:color-mix(in srgb,var(--caution) 30%,transparent)}::highlight(${HIT}){background-color:var(--caution);color:var(--background)}`

/** Where `line` is drawn. Side by side, an unchanged line is there twice: this is the right one. */
export function drawnLine(root: ParentNode, line: DiffLine): Element | undefined {
  const old = line.kind === '-'
  return [...root.querySelectorAll(`[data-line="${old ? line.old : line.new}"]`)].find((el) =>
    old
      ? el.getAttribute('data-line-type') === 'change-deletion'
      : el.getAttribute('data-line-type') !== 'change-deletion' && !el.closest('[data-deletions]')
  )
}
