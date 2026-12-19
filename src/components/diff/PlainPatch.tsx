/** A patch as plain text: shown while the diff view loads, and for text that is not a diff. */
import { cn } from '../../lib/utils'

/** The patch's text, unstyled, in the code font. */
export function PlainPatch({ patch, className }: { patch: string; className?: string }) {
  return (
    <pre
      className={cn('overflow-x-auto px-2.5 py-2 font-mono text-[12.5px] select-text', className)}
    >
      {patch}
    </pre>
  )
}
