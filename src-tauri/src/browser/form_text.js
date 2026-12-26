/**
 * Whether the page holds text the user typed ('typed') or not ('clean'). Nexum runs it once,
 * just before freeing a page that is out of view; it changes nothing in the page.
 */
;(() => {
  const TEXTLESS = /^(button|submit|reset|hidden|checkbox|radio|image|range|color)$/
  // The browser's own mark that the user changed a field. A framework that writes the value
  // back as the default (React does) can't hide typed text from it.
  const touched = (el) => {
    try {
      return el.matches(':user-valid, :user-invalid')
    } catch {
      return false
    }
  }
  const typed = (root) => {
    for (const el of root.querySelectorAll('*')) {
      const active = el === root.activeElement
      if (el.localName === 'textarea' || (el.localName === 'input' && !TEXTLESS.test(el.type))) {
        if (el.value !== el.defaultValue || (el.value && (active || touched(el)))) {
          return true
        }
      } else if (el.localName === 'iframe') {
        // Another site's frame can't be read: it counts only while it has the focus.
        // shortcut: text typed in such a frame and then left is not seen, until the engine tells us.
        if (el.contentDocument ? typed(el.contentDocument) : active) {
          return true
        }
      } else if (el.isContentEditable && el.textContent.trim()) {
        return true
      } else if (el.shadowRoot && typed(el.shadowRoot)) {
        return true
      }
    }
    return false
  }
  try {
    return typed(document) ? 'typed' : 'clean'
  } catch {
    return 'typed'
  }
})()
