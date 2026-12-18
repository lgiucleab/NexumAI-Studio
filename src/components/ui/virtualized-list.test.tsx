/** Tests for the windowed list: short lists stay plain, long ones render only a window. */
import { render, screen } from '@testing-library/react'
import { useCallback, useMemo, useState } from 'react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { VirtualizedList } from './virtualized-list'

/** happy-dom has no layout: give the scroller a 240 px tall box. */
function sized(el: HTMLDivElement | null) {
  if (el) {
    el.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      width: 300,
      height: 240,
      bottom: 240,
      right: 300,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })
    Object.defineProperty(el, 'clientHeight', { value: 240, configurable: true })
    Object.defineProperty(el, 'offsetHeight', { value: 240, configurable: true })
  }
}

const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
// happy-dom has no layout: every row measures 24 px tall (TanStack reads offsetHeight), as a real one would.
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 24
  })
})
afterEach(() => {
  if (offsetHeight) {
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight)
  }
})

/** Each row is its own key. */
const key = (r: string) => r

/** A scroller holding a list of `n` numbered rows. */
function List({ n, active }: { n: number; active?: string }) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  // The list needs stable rows and key function, as real callers memoize them.
  const rows = useMemo(() => Array.from({ length: n }, (_, i) => `row ${i}`), [n])
  const attach = useCallback((el: HTMLDivElement | null) => {
    sized(el)
    setScroller(el)
  }, [])
  return (
    <div ref={attach} style={{ height: 240, overflow: 'auto' }}>
      <VirtualizedList
        rows={rows}
        getRowKey={key}
        renderRow={(r) => <div>{r}</div>}
        scrollElement={scroller}
        activeRowKey={active}
      />
    </div>
  )
}

test('a short list renders every row in natural flow', () => {
  render(<List n={49} />)
  expect(screen.getAllByText(/^row /)).toHaveLength(49)
  expect(screen.queryByTestId('virtualized-list')).toBeNull()
})

test('a long list renders only a window of rows', () => {
  render(<List n={5000} />)
  expect(screen.getByTestId('virtualized-list')).toBeInTheDocument()
  const shown = screen.getAllByText(/^row /).length
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan(60)
})

test('an active row far outside the window is still mounted', () => {
  render(<List n={5000} active="row 4000" />)
  expect(screen.getByText('row 4000')).toBeInTheDocument()
})
