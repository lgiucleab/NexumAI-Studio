/**
 * Test helper: happy-dom has no layout, so a windowed list would measure every row 0 px tall and
 * mount them all. This gives every element a height (rows) and a viewport size, like a browser.
 */
import { afterEach } from 'vitest'

const KEYS = ['offsetHeight', 'clientHeight'] as const
const saved = KEYS.map(
  (k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const
)

/** Every element reports `row` px tall and a `viewport` px client height until the test ends. */
export function mockLayout({ row = 24, viewport = 600 }: { row?: number; viewport?: number } = {}) {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => row
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => viewport
  })
}

afterEach(() => {
  for (const [k, d] of saved) {
    Object.defineProperty(HTMLElement.prototype, k, d ?? { configurable: true, value: 0 })
  }
})
