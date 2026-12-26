/**
 * "Show spaces and tabs" for a drawn diff. The marks are drawn by CSS over the real characters,
 * so copying a line still gives its own text.
 */

/** The marks' look, for the diff's shadow root. */
export const SPACES_CSS =
  '[data-ws]{position:relative}[data-ws]::before{content:attr(data-ws);position:absolute;left:0;opacity:.45;pointer-events:none}'

/** Wraps each run of spaces and each tab of the drawn lines, once. */
export function markSpaces(root: ParentNode): void {
  for (const line of root.querySelectorAll('[data-line]')) {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    const texts: Text[] = []
    while (walker.nextNode()) {
      const text = walker.currentNode as Text
      if (/[ \t]/.test(text.data) && !text.parentElement?.hasAttribute('data-ws')) {
        texts.push(text)
      }
    }
    for (const text of texts) {
      text.replaceWith(
        ...text.data
          .split(/( +|\t)/)
          .filter(Boolean)
          .map((part) => {
            if (!/^[ \t]/.test(part)) {
              return part
            }
            const mark = document.createElement('span')
            mark.setAttribute('data-ws', part === '\t' ? '→' : '·'.repeat(part.length))
            mark.textContent = part
            return mark
          })
      )
    }
  }
}
