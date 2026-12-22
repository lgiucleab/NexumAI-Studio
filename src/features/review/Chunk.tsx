/**
 * One changed chunk in Review, with Keep / Unkeep / Undo, and the lines of any hunk with their
 * comments.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DiffView, type DiffLineTarget } from '../../components/diff'
import { hunkPatch } from '../../components/diff/patch'
import { CheckIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import { Textarea } from '../../components/ui/textarea'
import type { DiffLine, Hunk } from '../../lib/api'
import { cn } from '../../lib/cn'
import { targetKey, useApp } from '../../stores/app'
import type { ReviewComment } from './prompt'
import { useReviewView } from './view'

/** Props of one chunk card. An untracked file's single chunk acts on the whole file. */
type ChunkProps = {
  hunk: Hunk
  path: string
  untracked: boolean
  busy: boolean
  /** Without these (a comparison, or space changes left out) it can't be kept or undone. */
  onKeep?: () => void
  onUndo?: () => void
}

/** One chunk: its header, Keep or Unkeep, Undo, and the lines with comments. */
export function Chunk({ hunk, path, untracked, busy, onKeep, onUndo }: ChunkProps) {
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
        <span className="font-mono text-[12.5px] text-faint">{hunk.header}</span>
        {hunk.kept && (
          <span className="flex items-center gap-1 text-[12.5px] text-green">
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
      <HunkLines hunk={hunk} path={path} />
    </section>
  )
}

/** A hunk's lines with the comments on them; a click on a number opens the comment box. */
export function HunkLines({ hunk, path }: { hunk: Hunk; path: string }) {
  const { t } = useTranslation()
  const spaces = useReviewView((s) => s.spaces)
  const [open, setOpen] = useState<DiffLine | null>(null)
  const all = useApp((s) => (s.review ? s.reviewComments[targetKey(s.review.target)] : undefined))
  const remove = useApp((s) => s.removeComment)
  const patch = useMemo(() => hunkPatch(hunk), [hunk])
  // The line under a clicked number: removed lines count on the old side.
  const onLine = useCallback(
    ({ lineNumber, side }: DiffLineTarget) => {
      const line = hunk.lines.find((l) =>
        side === 'deletions'
          ? l.kind === '-' && l.old === lineNumber
          : l.kind !== '-' && l.new === lineNumber
      )
      if (line) {
        setOpen(line)
      }
    },
    [hunk]
  )
  // This chunk's comments (matched by line and code, as they were added) and the open box.
  const annotations = useMemo(() => {
    const notes = (all ?? []).flatMap((comment, index) => {
      const line = hunk.lines.find((l) => lineNo(l) === comment.line && l.text === comment.code)
      return comment.path === path && line ? [{ ...at(line), metadata: { comment, index } }] : []
    })
    return open ? [...notes, { ...at(open), metadata: { box: open } }] : notes
  }, [all, hunk, path, open])
  return (
    <>
      {/* The diff's line numbers take only the pointer: these give the keyboard and screen
          readers a button per line, out of sight until one has focus. */}
      <div className="sr-only flex-wrap gap-1 border-b border-border px-3 py-1.5 focus-within:not-sr-only focus-within:flex">
        {hunk.lines.map((l, i) => (
          <Button
            key={i}
            type="button"
            variant="outline"
            size="sm"
            aria-label={t('review.comment', { line: lineNo(l) })}
            onClick={() => setOpen(l)}
            className="font-mono"
          >
            {l.kind.trim() || ' '}
            {lineNo(l)}
          </Button>
        ))}
      </div>
      <DiffView<Note>
        path={path}
        patch={patch}
        spaces={spaces}
        annotations={annotations}
        onLineNumberClick={onLine}
        renderAnnotation={({ metadata: n }) =>
          'box' in n ? (
            <CommentBox path={path} line={n.box} onDone={() => setOpen(null)} />
          ) : (
            <CommentNote comment={n.comment} onRemove={() => remove(n.index)} />
          )
        }
      />
    </>
  )
}

/** The number a comment points at: the new side, or the old one for a removed line. */
const lineNo = (l: DiffLine) => l.new ?? l.old ?? 0

/** What sits under a line: a saved comment (with its index for Remove) or the open input. */
type Note = { comment: ReviewComment; index: number } | { box: DiffLine }

/** Where a line's notes go in the diff: removed lines on the old side, the rest on the new. */
const at = (l: DiffLine) => ({
  side: l.kind === '-' ? ('deletions' as const) : ('additions' as const),
  lineNumber: lineNo(l)
})

/** A comment already added on a line, with Remove. */
function CommentNote({ comment, onRemove }: { comment: ReviewComment; onRemove: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="mx-3 my-1 rounded-[7px] border border-border bg-default px-3 py-1.5 font-sans">
      <div className="flex items-center text-[12px] text-faint">
        {t('review.yourComment', { line: comment.line })}
        <button type="button" className="ml-auto" onClick={onRemove}>
          {t('review.remove')}
        </button>
      </div>
      <div className="text-[13.5px]">{comment.text}</div>
    </div>
  )
}

/** The comment input under a line; Add saves it with the line's code. */
function CommentBox({ path, line, onDone }: { path: string; line: DiffLine; onDone: () => void }) {
  const { t } = useTranslation()
  const addComment = useApp((s) => s.addComment)
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  // The diff slots this box in after it mounts, so autoFocus would land on nothing: focus next frame.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  const add = () => {
    if (!text.trim()) {
      return
    }
    addComment({ path, line: lineNo(line), code: line.text, text: text.trim() })
    onDone()
  }
  return (
    <div className="mx-3 my-1 flex gap-2 font-sans">
      <Textarea
        ref={input}
        rows={2}
        value={text}
        placeholder={t('review.commentPlaceholder')}
        aria-label={t('review.commentPlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            add()
          }
          if (e.key === 'Escape') {
            onDone()
          }
        }}
        className="min-h-0 flex-1 text-[13.5px]"
      />
      <div className="flex flex-col gap-1">
        <Button type="button" variant="outline" size="sm" onClick={add}>
          {t('review.addComment')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          {t('review.cancel')}
        </Button>
      </div>
    </div>
  )
}
