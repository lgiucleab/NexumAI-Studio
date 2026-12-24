/**
 * The diff view, loaded on first use so @pierre/diffs stays out of the main bundle; its patch
 * shows as plain text meanwhile.
 */
import { lazy, Suspense } from 'react'
import type { DiffViewProps } from './DiffView'
import { PlainPatch } from './PlainPatch'

export type { DiffLineTarget, DiffRange, DiffViewProps } from './DiffView'

const Lazy = lazy(() => import('./DiffView'))

/** A file's patch drawn by @pierre/diffs (see `DiffView.tsx`). */
export function DiffView<A>(props: DiffViewProps<A>) {
  return (
    <Suspense fallback={<PlainPatch patch={props.patch} className={props.className} />}>
      <Lazy {...(props as DiffViewProps<unknown>)} />
    </Suspense>
  )
}
