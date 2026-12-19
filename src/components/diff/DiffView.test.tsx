/** Tests for the diff view on @pierre/diffs: lines drawn, comments as annotations, line clicks. */
import { render, screen, waitFor } from '@testing-library/react'
import { beforeAll, expect, test, vi } from 'vitest'
import { ensurePierreHighlightsLoaded } from '../../lib/syntax/pierre-loader'
import { servePierreWasm } from '../../test/pierre'
import DiffView from './DiffView'

beforeAll(async () => {
  servePierreWasm()
  await ensurePierreHighlightsLoaded()
})

const PATCH = '@@ -1,2 +1,2 @@\n const a = 1\n-let b = 2\n+let b = 3\n'

/** The diff's shadow root, once its rows are drawn. */
async function rows(container: HTMLElement) {
  return waitFor(() => {
    const root = container.querySelector('diffs-container')?.shadowRoot
    expect(root?.querySelectorAll('[data-line]').length).toBe(3)
    return root!
  })
}

test('the diff draws every line of the patch', async () => {
  const { container } = render(<DiffView path="a.ts" patch={PATCH} />)
  const root = await rows(container)
  expect(root.textContent).toContain('let b = 3')
})

test('a patch that is not a diff is shown as plain text', () => {
  render(<DiffView path="a.ts" patch="+1" />)
  expect(screen.getByText('+1')).toBeInTheDocument()
})

test('annotations show under their line', async () => {
  const { container } = render(
    <DiffView
      path="a.ts"
      patch={PATCH}
      annotations={[{ side: 'additions', lineNumber: 2, metadata: 'Rename it' }]}
      renderAnnotation={(a) => <p>{a.metadata}</p>}
    />
  )
  await rows(container)
  expect(await screen.findByText('Rename it')).toBeInTheDocument()
})

test('a click on a line number reports the line and its side', async () => {
  const onLine = vi.fn()
  const { container } = render(<DiffView path="a.ts" patch={PATCH} onLineNumberClick={onLine} />)
  const root = await rows(container)
  const added = root.querySelector('[data-column-number][data-line-type="change-addition"]')!
  added.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0 }))
  added.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true, button: 0 }))
  added.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, button: 0 }))
  await waitFor(() => expect(onLine).toHaveBeenCalledWith({ lineNumber: 2, side: 'additions' }))
})
