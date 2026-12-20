/** Tests for the Source Control file list: windowing, the remembered tree view, folder actions. */
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ChangedFile } from '../../lib/api'
import { mockLayout } from '../../test/layout'
import { TooltipProvider } from '../../components/ui/tooltip'
import { ScmFiles } from './ScmFiles'

/** `n` unstaged files, made once so the list sees stable rows. */
const files = (n: number): ChangedFile[] =>
  Array.from({ length: n }, (_, i) => ({
    path: `src/f${i}.ts`,
    code: 'M',
    staged: false,
    unstaged: true,
    work: 'M'
  }))
const many = files(5000)
const onPaths = vi.fn()

/** The list inside a scroller, as the Changes tab holds it. */
function InScroller({ list }: { list: ChangedFile[] }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  return (
    <TooltipProvider>
      <div ref={setEl} style={{ overflow: 'auto' }}>
        <ScmFiles
          files={list}
          scrollElement={el}
          busy={false}
          onOpen={() => {}}
          onPaths={onPaths}
          ask={() => {}}
          onReview={() => {}}
        />
      </div>
    </TooltipProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  onPaths.mockClear()
})

test('5,000 changed files mount only a window of rows', () => {
  mockLayout()
  render(<InScroller list={many} />)
  expect(screen.getAllByRole('listitem').length).toBeLessThan(100)
})

test('the tree view is remembered, and a folder stages everything under it', () => {
  const { unmount } = render(<InScroller list={files(3)} />)
  fireEvent.click(screen.getByRole('button', { name: 'View as tree' }))
  unmount()
  render(<InScroller list={files(3)} />)
  expect(screen.getByRole('button', { name: 'View as list' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Stage folder' }))
  expect(onPaths).toHaveBeenCalledWith('stage', ['src/f0.ts', 'src/f1.ts', 'src/f2.ts'])
})
