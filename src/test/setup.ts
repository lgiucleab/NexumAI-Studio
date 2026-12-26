/**
 * Vitest setup: DOM matchers, automatic cleanup between tests, and i18n in
 * English so tests can look up the same text the user sees.
 */
import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import { toast } from 'sonner'
import i18n from '../i18n'

void i18n.changeLanguage('en')
// Toasts live in sonner's module state, so each test starts with none on screen.
afterEach(() => {
  cleanup()
  toast.dismiss()
})

// happy-dom lacks these browser APIs; Radix (Switch, Select) calls them.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}
Element.prototype.scrollIntoView ??= () => {}

// The effort slider's animation loop watches visibility and draws on canvases; happy-dom has neither.
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
} as unknown as typeof IntersectionObserver
HTMLCanvasElement.prototype.getContext = (() =>
  null) as typeof HTMLCanvasElement.prototype.getContext
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  onchange: null,
  dispatchEvent: () => false
})) as unknown as typeof window.matchMedia

// happy-dom leaves `display` empty for elements its default stylesheet skips (span, b, code…).
// Accessible-name computation reads an empty display as a block and adds spaces ("/ recap"),
// so report those elements as inline, as a browser would.
const computed = window.getComputedStyle.bind(window)
window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
  const style = computed(el, pseudo)
  if (style.display) {
    return style
  }
  return new Proxy(style, {
    get(target, key) {
      if (key === 'display') {
        return 'inline'
      }
      if (key === 'getPropertyValue') {
        return (name: string) => (name === 'display' ? 'inline' : target.getPropertyValue(name))
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}) as typeof window.getComputedStyle

// Browsers mark an animation's `finished` rejection as handled when it is
// cancelled; happy-dom doesn't, so every cancelled animation (the effort
// slider's cleanups) would surface as an unhandled rejection.
const cancel = Animation.prototype.cancel
Animation.prototype.cancel = function (this: Animation) {
  this.finished.catch(() => {})
  cancel.call(this)
}

// happy-dom's parser drops an <svg> root inside DOMPurify (Chromium keeps it), so diagrams would lose
// their <svg>. Pass markup through here; the e2e tests run the real sanitizer in Chromium.
vi.mock('dompurify', () => ({ default: { sanitize: (markup: string) => markup } }))

// happy-dom calls any Alt key AltGr; a browser only the real one.
const modifierState = KeyboardEvent.prototype.getModifierState
KeyboardEvent.prototype.getModifierState = function (key) {
  return key !== 'AltGraph' && modifierState.call(this, key)
}
