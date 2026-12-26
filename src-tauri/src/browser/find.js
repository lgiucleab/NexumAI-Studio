// Finds `query` in the page as a reader sees it, marks every hit and scrolls to hit `at`
// (null: the first one at or below the top of the screen). Returns { at, total }; an empty
// query removes the marks. Run only while the Browser's find bar is open; it adds nothing to
// the page's document, only highlights, which no page style or script policy blocks.
// shortcut: text inside frames and web components is not searched, add them if users miss it.
// oxlint-disable-next-line no-unused-vars -- the backend wraps it and calls it with its arguments
function find(query, at) {
  const ALL = 'nexum-find'
  const NOW = 'nexum-find-now'
  const MOST = 1000
  // Older web views have no highlights: the current hit is selected instead.
  const marks = typeof Highlight === 'function' && CSS.highlights
  const sheets = [...document.adoptedStyleSheets]
  const ours = (s) => s.cssRules[0]?.cssText.includes(ALL)
  const clear = () => {
    CSS.highlights?.delete(ALL)
    CSS.highlights?.delete(NOW)
    document.adoptedStyleSheets = sheets.filter((s) => !ours(s))
    return { at: 0, total: 0 }
  }
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (!words.length || !document.body) {
    return clear()
  }

  // The visible text as one string, with where each text node starts in it. A NUL between
  // blocks keeps a hit from running from one paragraph into the next.
  let text = ''
  const nodes = []
  const starts = []
  const walk = (el) => {
    const style = getComputedStyle(el)
    if (
      style.display === 'none' ||
      /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TEXTAREA|SELECT)$/i.test(el.tagName)
    ) {
      return
    }
    const block = !/^(inline|contents)/.test(style.display) || el.tagName === 'BR'
    const seen = style.visibility === 'visible'
    text += block ? '\0' : ''
    for (const child of el.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child)
      } else if (child.nodeType === Node.TEXT_NODE && seen && child.data) {
        nodes.push(child)
        starts.push(text.length)
        text += child.data
      }
    }
    text += block ? '\0' : ''
  }
  walk(document.body)

  // The text node (and place in it) at `index` of the string.
  const place = (index) => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (starts[mid] <= index) {
        low = mid
      } else {
        high = mid - 1
      }
    }
    return [nodes[low], index - starts[low]]
  }
  const pattern = words.map((w) => w.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('\\s+')
  const ranges = []
  for (const hit of text.matchAll(new RegExp(pattern, 'gi'))) {
    const range = document.createRange()
    const [last, end] = place(hit.index + hit[0].length - 1)
    range.setStart(...place(hit.index))
    range.setEnd(last, end + 1)
    if (ranges.push(range) === MOST) {
      break
    }
  }
  if (!ranges.length) {
    return clear()
  }

  const below = ranges.findIndex((r) => r.getBoundingClientRect().bottom > 0)
  const index = at === null ? Math.max(below, 0) : Math.min(at, ranges.length - 1)
  const now = ranges[index]
  if (marks) {
    CSS.highlights.set(ALL, new Highlight(...ranges))
    const current = new Highlight(now)
    current.priority = 1
    CSS.highlights.set(NOW, current)
    if (!sheets.some(ours)) {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(
        `::highlight(${ALL}) { background: #ffe58a; color: #000 }
         ::highlight(${NOW}) { background: #ff9632; color: #000 }`
      )
      document.adoptedStyleSheets = [...sheets, sheet]
    }
  } else {
    const selection = getSelection()
    selection.removeAllRanges()
    selection.addRange(now)
  }
  const { top, bottom } = now.getBoundingClientRect()
  if (at !== null || top < 0 || bottom > innerHeight) {
    now.startContainer.parentElement.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
  return { at: index, total: ranges.length }
}
