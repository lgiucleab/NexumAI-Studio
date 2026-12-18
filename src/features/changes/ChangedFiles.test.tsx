/** Tests for the changed-files list: a long list is windowed inside its scroller. */
import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import { expect, test } from 'vitest'
import type { ChangedFile } from '../../lib/api'
import { mockLayout } from '../../test/layout'
import { ChangedFiles } from './ChangedFiles'

/** `n` changed files, made once so the list sees stable rows. */
const files = (n: number): ChangedFile[] =>
  Array.from(
    { length: n },
    (_, i) => ({ path: `src/f${i}.ts`, code: 'M', staged: false }) as ChangedFile
  )
const many = files(5000)

/** The list inside a scroller, as the Changes tab holds it. */
function InScroller({ list }: { list: ChangedFile[] }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  return (
    <div ref={setEl} style={{ overflow: 'auto' }}>
      <ChangedFiles files={list} scrollElement={el} onOpen={() => {}} />
    </div>
  )
}

test('5,000 changed files mount only a window of rows', () => {
  mockLayout()
  render(<InScroller list={many} />)
  const rows = screen.getAllByRole('button').length
  expect(rows).toBeGreaterThan(0)
  expect(rows).toBeLessThan(100)
  expect(screen.getByRole('list')).toBeInTheDocument()
})

test('a short list shows every file', () => {
  render(<InScroller list={files(3)} />)
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
})
