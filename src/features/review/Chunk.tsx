/** One changed chunk in Review, with Keep / Unkeep / Undo and its lines. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { CheckIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import type { Hunk } from '../../lib/api'
import { cn } from '../../lib/cn'
import { HunkLines } from './CommentParts'
import type { ReviewComment } from './comments'

/** Props of one chunk card. An untracked file's single chunk acts on the whole file. */
type ChunkProps = {
  hunk: Hunk
  path: string
  comments: ReviewComment[]
  untracked: boolean
  busy: boolean
  /** Without these (a comparison, space changes left out, or another text encoding) it can't be kept or undone. */
  onKeep?: () => void
  onUndo?: () => void
}

/** "Lines 4–9", as the file is now (as it was, for lines only taken out). */
function where(t: TFunction, hunk: Hunk): string {
  const now = hunk.lines.flatMap((l) => l.new ?? [])
  const lines = now.length > 0 ? now : hunk.lines.flatMap((l) => l.old ?? [])
  return t('review.lines', { from: lines[0] ?? 0, to: lines.at(-1) ?? 0 })
}

/** One chunk: its header, Keep or Unkeep, Undo, and the lines with comments. */
export function Chunk({ hunk, path, comments, untracked, busy, onKeep, onUndo }: ChunkProps) {
  const { t } = useTranslation()
  return (
    <section
      data-change
      tabIndex={-1}
      aria-label={hunk.header}
      className={cn(
        'mb-3 scroll-mt-4 outline-none focus:ring-2 focus:ring-ring overflow-hidden rounded-[9px] border border-border',
        hunk.kept && 'opacity-70'
      )}
    >
      <div className="flex items-center gap-2 border-b border-border bg-default px-3 py-1">
        <span className="text-[13px] text-faint">{where(t, hunk)}</span>
        {hunk.kept && (
          <span className="flex items-center gap-1 text-[13px] text-green">
            <CheckIcon />
            {t('review.kept')}
          </span>
        )}
        <div className="ml-auto flex gap-2">
          {!hunk.kept && onUndo && (
            <Button type="button" disabled={busy} variant="outline" size="sm" onClick={onUndo}>
              {t('review.undo')}
            </Button>
          )}
          {(!hunk.kept || !untracked) && onKeep && (
            <Button type="button" disabled={busy} variant="outline" size="sm" onClick={onKeep}>
              {t(hunk.kept ? 'review.unkeep' : 'review.keep')}
            </Button>
          )}
        </div>
      </div>
      <HunkLines hunk={hunk} path={path} comments={comments} />
    </section>
  )
}
