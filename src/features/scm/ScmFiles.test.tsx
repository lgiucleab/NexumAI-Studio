/** Tests for the Source Control file list: windowing, the remembered tree view, folder actions. */
import { fireEvent, render, screen } from '@testing-library/react'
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
const onTick = vi.fn()
/** Every file goes in. */
const all = () => true

/** The files, as the Changes tab shows them. */
function Files({ list }: { list: ChangedFile[] }) {
  return (
    <TooltipProvider>
      <ScmFiles
        files={list}
        busy={false}
        tick={all}
        onTick={onTick}
        onDiscard={() => {}}
        onOpen={() => {}}
        onReview={() => {}}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  onTick.mockClear()
})

test('5,000 changed files mount only a window of rows', () => {
  mockLayout()
  render(<Files list={many} />)
  expect(screen.getAllByRole('listitem').length).toBeLessThan(100)
})

test('the tree view is remembered, and a folder unticks everything under it', () => {
  const { unmount } = render(<Files list={files(3)} />)
  fireEvent.click(screen.getByRole('button', { name: 'View as tree' }))
  unmount()
  render(<Files list={files(3)} />)
  expect(screen.getByRole('button', { name: 'View as list' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: 'src' }))
  expect(onTick).toHaveBeenCalledWith(['src/f0.ts', 'src/f1.ts', 'src/f2.ts'], false)
})
