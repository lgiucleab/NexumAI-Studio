/** The lines of a hunk in Review with the comments on them, and the comments themselves. */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { create } from 'zustand'
import { DiffView, type DiffLineTarget, type DiffRange } from '../../components/diff'
import { hunkPatch } from '../../components/diff/patch'
import { Button } from '../../components/ui/button'
import { Textarea } from '../../components/ui/textarea'
import type { DiffLine, GitTarget, Hunk } from '../../lib/api'
import { useBreakpoint } from '../../lib/breakpoint'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { DOT } from '../chat/format'
import { AgentLinesContext } from './agents'
import {
  addComment,
  editComment,
  isOn,
  lineNo,
  linesBetween,
  resolveComment,
  type ReviewComment
} from './comments'
import { useReviewView } from './view'

/** The line picked with a click, one in the whole screen; C comments on it. */
const usePicked = create<{ line: DiffLine | null }>()(() => ({ line: null }))

/** What sits under a line: a comment, or the box for a new one on these lines. */
type Note = { comment: ReviewComment } | { box: DiffLine[] }

/** Where a line is in the diff: removed lines on the old side, the rest on the new. */
const at = (l: DiffLine) => ({
  side: l.kind === '-' ? ('deletions' as const) : ('additions' as const),
  lineNumber: lineNo(l)
})

/** Lines as the diff draws them picked. */
const span = (lines: DiffLine[]) => ({ from: at(lines[0]!), to: at(lines.at(-1)!) })

/** Whether a key press belongs to a field or a dialog. */
const isTyping = (e: KeyboardEvent) =>
  (e.composedPath()[0] as Element | undefined)?.closest?.(
    'input, textarea, [contenteditable], [role=dialog], [role=menu]'
  )

/** Props: the hunk, its file, and the comments on its lines. */
type Props = { hunk: Hunk; path: string; comments: ReviewComment[] }

/**
 * A hunk's lines: a click on a number comments on it, a drag over several or a Shift-click on a
 * second one comments on all of them, a click on a line picks it for C.
 */
export function HunkLines({ hunk, path, comments }: Props) {
  const { t } = useTranslation()
  const agents = useContext(AgentLinesContext)
  const marks = hunk.kept ? agents.kept : agents.now
  const spaces = useReviewView((s) => s.spaces)
  const split = useReviewView((s) => s.split)
  const wide = useBreakpoint() === 'desktop'
  const target = useApp((s) => s.review?.target)
  const [open, setOpen] = useState<DiffLine[] | null>(null)
  const picked = usePicked((s) => (s.line && hunk.lines.includes(s.line) ? s.line : null))
  const patch = useMemo(() => hunkPatch(hunk), [hunk])
  const find = useCallback(
    ({ lineNumber, side }: DiffLineTarget) =>
      hunk.lines.find((l) =>
        // Side by side, an unchanged line can be picked on the left too.
        side === 'deletions' ? l.old === lineNumber : l.kind !== '-' && l.new === lineNumber
      ) ?? null,
    [hunk]
  )
  const onNumber = useCallback(
    (target: DiffLineTarget) => {
      const line = find(target)
      // The + is on the last line of those picked: it keeps them.
      setOpen((now) => (line && now?.at(-1) === line ? now : line && [line]))
    },
    [find]
  )
  const onRange = useCallback(
    ({ from, to }: DiffRange) => {
      const [a, b] = [find(from), find(to)]
      setOpen(a && b && linesBetween(hunk.lines, a, b))
    },
    [find, hunk]
  )
  const onLine = useCallback((l: DiffLineTarget) => usePicked.setState({ line: find(l) }), [find])
  useEffect(() => {
    if (!picked) {
      return
    }
    /** C opens the box on the picked line; Escape lets it go. */
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) {
        return
      }
      if (e.key.toLowerCase() === 'c') {
        e.preventDefault()
        setOpen([picked])
      } else if (e.key === 'Escape') {
        usePicked.setState({ line: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picked])
  const annotations = useMemo(() => {
    const notes = comments.flatMap((comment) => {
      const line = hunk.lines.find((l) => isOn(comment, l))
      return line ? [{ ...at(line), metadata: { comment } }] : []
    })
    return open ? [...notes, { ...at(open.at(-1)!), metadata: { box: open } }] : notes
  }, [comments, hunk, open])
  if (!target) {
    return null
  }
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
            aria-label={[
              t('review.comment', { line: lineNo(l) }),
              l.new !== null && marks?.get(l.new)
            ]
              .filter(Boolean)
              .join(DOT)}
            title={t('review.commentMore')}
            onClick={(e) =>
              setOpen(e.shiftKey && open ? linesBetween(hunk.lines, open[0]!, l) : [l])
            }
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
        split={split && wide}
        marks={marks}
        annotations={annotations}
        picked={open ? span(open) : picked ? span([picked]) : undefined}
        onLineNumberClick={onNumber}
        onRange={onRange}
        onLineClick={onLine}
        renderAnnotation={({ metadata: n }) =>
          'box' in n ? (
            <CommentBox
              title={
                n.box.length > 1
                  ? t('review.lines', { from: lineNo(n.box[0]!), to: lineNo(n.box.at(-1)!) })
                  : undefined
              }
              onSave={(text) => addComment(target, path, hunk, n.box, text)}
              onDone={() => setOpen(null)}
            />
          ) : (
            <CommentNote target={target} comment={n.comment} />
          )
        }
      />
    </>
  )
}

/** A comment, with Edit and Delete; it says so when its line is gone. */
export function CommentNote({ target, comment }: { target: GitTarget; comment: ReviewComment }) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  if (editing) {
    return (
      <CommentBox
        text={comment.text}
        onSave={(text) => editComment(target, comment.id, text)}
        onDone={() => setEditing(false)}
      />
    )
  }
  return (
    <div
      className={cn(
        'mx-3 my-1 rounded-[7px] border border-border bg-default px-3 py-1.5 font-sans',
        (comment.gone || comment.sent) && 'opacity-70'
      )}
    >
      <div className="flex items-center gap-3 text-[12px] text-faint">
        <span>
          {comment.gone
            ? t('review.lineGone')
            : comment.from === undefined
              ? t('review.yourComment', { line: comment.line })
              : t('review.yourCommentRange', { from: comment.from, to: comment.line })}
        </span>
        {comment.sent && <span>{t('review.sentMark')}</span>}
      </div>
      <div className="text-[14px] whitespace-pre-wrap">{comment.text}</div>
      <div className="mt-1 -ml-2 flex gap-1">
        <Button type="button" variant="ghost" size="xs" onClick={() => setEditing(true)}>
          {t('review.edit')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => resolveComment(target, comment.id)}
        >
          {t('review.delete')}
        </Button>
      </div>
    </div>
  )
}

/** The box a comment is written in; Enter saves it, Escape leaves it. */
function CommentBox(p: {
  title?: string
  text?: string
  onSave: (text: string) => void
  onDone: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState(p.text ?? '')
  const input = useRef<HTMLTextAreaElement>(null)
  // The diff slots this box in after it mounts, so autoFocus would land on nothing: focus next frame.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])
  const save = () => {
    if (text.trim()) {
      p.onSave(text.trim())
      p.onDone()
    }
  }
  return (
    <div className="mx-3 my-1 flex flex-wrap gap-2 font-sans">
      {p.title && <div className="w-full text-[12px] text-faint">{p.title}</div>}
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
            save()
          }
          if (e.key === 'Escape') {
            p.onDone()
          }
        }}
        className="min-h-0 flex-1 text-[14px]"
      />
      <div className="flex flex-col gap-1">
        <Button type="button" size="sm" onClick={save}>
          {t(p.text === undefined ? 'review.addComment' : 'review.save')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={p.onDone}>
          {t('review.cancel')}
        </Button>
      </div>
    </div>
  )
}
