/** The reviewed file's changes: pictures, then the chunks with the unchanged lines around them. */
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import type { FileDiff, GitTarget, Hunk } from '../../lib/api'
import { AgentLinesContext, useAgentLines } from './agents'
import { Chunk } from './Chunk'
import { CommentNote, HunkLines } from './CommentParts'
import { followFile, isOn, useCommentsOf, type ReviewComment } from './comments'
import { withGaps, type Part } from './gaps'
import { Pictures, isPicture } from './Pictures'
import { useReviewView } from './view'

/** Props: the file, what it is compared with, and what Keep and Undo do. */
type Props = {
  target: GitTarget
  diff: FileDiff
  /** The commit compared with; without one, chunks can be kept and undone. */
  base?: string
  busy: boolean
  onKeep: (hunk: Hunk) => void
  onUndo: (hunk: Hunk) => void
}

/** The whole text of the file as staged and as it is, once read; null where there is none. */
function useTexts(target: GitTarget, diff: FileDiff) {
  const [texts, setTexts] = useState<{ diff: FileDiff; kept: string | null; now: string | null }>()
  const latest = useRef(target)
  latest.current = target
  useEffect(() => {
    let gone = false
    const read = (kept: boolean) =>
      !diff.untracked && diff.hunks.some((h) => h.kept === kept)
        ? // Without the text the chunks still show, only the lines between them don't.
          api.reviewText(latest.current, diff.path, kept).catch(() => null)
        : Promise.resolve(null)
    void Promise.all([read(true), read(false)]).then(
      ([kept, now]) => gone || setTexts({ diff, kept, now })
    )
    return () => void (gone = true)
  }, [diff])
  return texts?.diff === diff ? texts : { kept: null, now: null }
}

/** No comments, always the same array. */
const NONE: ReviewComment[] = []

/** Each comment with the part it shows in: a change before the lines around one, once. */
function placed(parts: Part[], comments: ReviewComment[]) {
  const on = new Map<Hunk, ReviewComment[]>()
  const nowhere: ReviewComment[] = []
  const order = [...parts].sort(
    (a, b) => Number(a.gap) - Number(b.gap) || Number(a.hunk.kept) - Number(b.hunk.kept)
  )
  for (const c of comments) {
    const part = c.gone ? undefined : order.find((p) => p.hunk.lines.some((l) => isOn(c, l)))
    if (part) {
      on.set(part.hunk, [...(on.get(part.hunk) ?? []), c])
    } else {
      nowhere.push(c)
    }
  }
  return { on, nowhere }
}

/** The changes of one file. */
export function FileChanges({ target, diff, base, busy, onKeep, onUndo }: Props) {
  const { t } = useTranslation()
  const latest = useRef(target)
  latest.current = target
  const ignoreSpace = useReviewView((s) => s.ignoreSpace)
  const texts = useTexts(target, diff)
  const parts = useMemo(
    () => [
      ...withGaps(
        diff.hunks.filter((h) => h.kept),
        texts.kept
      ),
      ...withGaps(
        diff.hunks.filter((h) => !h.kept),
        texts.now
      )
    ],
    [diff, texts]
  )
  // A comparison's removed lines are not the ones the comments are on.
  useEffect(
    () => void followFile(latest.current, diff.path, base === undefined ? diff : undefined),
    [diff, base]
  )
  const comments = useCommentsOf(target)
  const { on, nowhere } = useMemo(
    () =>
      placed(
        parts,
        comments.filter((c) => c.path === diff.path)
      ),
    [parts, comments, diff.path]
  )
  const whole = diff.untracked
    ? diff.hunks.flatMap((h) => h.lines.map((l) => l.text)).join('\n')
    : null
  const agents = useAgentLines(target, diff.path, diff, {
    now: texts.now ?? whole,
    kept: texts.kept
  })
  const acts = base === undefined && (!ignoreSpace || diff.untracked)
  // A file's chunks have no patch when its text is not UTF-8; a new file's act on all of it.
  const odd = acts && !diff.untracked && diff.hunks.some((h) => !h.patch)
  const picture = isPicture(diff.path)
  return (
    <AgentLinesContext value={agents}>
      {picture && <Pictures target={target} path={diff.path} base={base} version={diff} />}
      {diff.binary && !picture && <p className="text-[14px] text-faint">{t('review.binary')}</p>}
      {!diff.binary && !picture && diff.hunks.length === 0 && (
        <p className="text-[14px] text-faint">{t('review.noDifference')}</p>
      )}
      {!acts && base === undefined && diff.hunks.length > 0 && (
        <p className="pb-3 text-[13px] text-faint">{t('review.spacesIgnored')}</p>
      )}
      {odd && <p className="pb-3 text-[13px] text-faint">{t('review.oddText')}</p>}
      {parts.map(({ gap, hunk }) =>
        gap ? (
          <Unchanged
            key={`gap ${hunk.header} ${hunk.kept}`}
            hunk={hunk}
            path={diff.path}
            comments={on.get(hunk) ?? NONE}
          />
        ) : (
          <Chunk
            key={hunk.header + hunk.kept}
            hunk={hunk}
            path={diff.path}
            comments={on.get(hunk) ?? NONE}
            untracked={diff.untracked}
            busy={busy}
            onKeep={acts && !odd ? () => onKeep(hunk) : undefined}
            onUndo={acts && !odd ? () => onUndo(hunk) : undefined}
          />
        )
      )}
      {nowhere.map((c) => (
        <CommentNote key={c.id} target={target} comment={c} />
      ))}
    </AgentLinesContext>
  )
}

/** Unchanged lines, folded unless the ⋯ menu says otherwise or a comment is on them. */
function Unchanged(p: { hunk: Hunk; path: string; comments: ReviewComment[] }) {
  const { t } = useTranslation()
  const fold = useReviewView((s) => s.fold)
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? (!fold || p.comments.length > 0)
  const Icon = open ? ChevronDownIcon : ChevronRightIcon
  return (
    <div className="mb-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-left text-[13px] text-faint hover:bg-accent hover:text-foreground"
      >
        <Icon aria-hidden className="size-3.5" />
        {t('review.unchanged', { n: p.hunk.lines.length })}
      </button>
      {open && (
        <div className="mt-1 overflow-hidden rounded-[9px] border border-border">
          <HunkLines hunk={p.hunk} path={p.path} comments={p.comments} />
        </div>
      )}
    </div>
  )
}
