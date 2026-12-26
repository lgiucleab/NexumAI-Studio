/** The bar beside lines agents wrote, for a drawn diff: hovering it says who, in what chat, when. */

/** The bar's look, for the diff's shadow root. */
export const MARKS_CSS =
  '[data-agent-line]{position:relative}[data-agent-line]::before{content:"";position:absolute;inset:0 auto 0 0;width:3px;background:var(--accent)}'

/** Marks the lines (by their number now) in `marks`, and unmarks the others. */
export function markLines(root: ParentNode, marks: ReadonlyMap<number, string>): void {
  for (const cell of root.querySelectorAll<HTMLElement>('[data-column-number]')) {
    const label =
      // Side by side, the lines on the left have their number before the change.
      cell.dataset.lineType === 'change-deletion' || cell.closest('[data-deletions]')
        ? undefined
        : marks.get(Number(cell.dataset.columnNumber))
    if (label) {
      cell.dataset.agentLine = ''
      cell.title = label
    } else if (cell.dataset.agentLine !== undefined) {
      delete cell.dataset.agentLine
      cell.removeAttribute('title')
    }
  }
}
