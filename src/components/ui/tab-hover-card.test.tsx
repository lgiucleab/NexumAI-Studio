/** Tests for the tab hover card: it opens after 600 ms, and only when the tab's name is cut off. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { TabHoverCard } from './tab-hover-card'
import { TooltipProvider } from './tooltip'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

/** A tab whose label is `width` px wide inside a 100 px box. */
function tab(width: number) {
  render(
    <TooltipProvider>
      <TabHoverCard
        title="Refactor the auth middleware"
        description="src/auth.ts"
        program={{ icon: null, name: 'Preview' }}
      >
        <button type="button">
          <span className="tab-label">Refactor the auth middleware</span>
        </button>
      </TabHoverCard>
    </TooltipProvider>
  )
  const label = document.querySelector<HTMLElement>('.tab-label')!
  Object.defineProperty(label, 'clientWidth', { value: 100 })
  Object.defineProperty(label, 'scrollWidth', { value: width })
  return screen.getByRole('button')
}

/** Hovers `trigger` and waits `ms`. */
function hover(trigger: HTMLElement, ms: number) {
  fireEvent.pointerMove(trigger, { pointerType: 'mouse' })
  act(() => vi.advanceTimersByTime(ms))
}

test('a cut-off name opens the card after 600 ms with the title, path and program', () => {
  vi.useFakeTimers()
  const trigger = tab(180)
  hover(trigger, 599)
  expect(document.querySelector('[data-tab-hover-card]')).toBeNull()
  hover(trigger, 1)
  const card = document.querySelector('[data-tab-hover-card]')!
  expect(card).toHaveTextContent('Refactor the auth middleware')
  expect(card).toHaveTextContent('src/auth.ts')
  expect(card).toHaveTextContent('Preview')
})

test('a name that fits opens no card', () => {
  vi.useFakeTimers()
  hover(tab(100), 700)
  expect(document.querySelector('[data-tab-hover-card]')).toBeNull()
})
