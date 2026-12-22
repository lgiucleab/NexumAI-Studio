/** The reviewed file's changes: pictures, then the chunks with the unchanged lines around them. */
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import type { FileDiff, GitTarget, Hunk } from '../../lib/api'
import { Chunk, HunkLines } from './Chunk'
import { withGaps } from './gaps'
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

/** The changes of one file. */
export function FileChanges({ target, diff, base, busy, onKeep, onUndo }: Props) {
  const { t } = useTranslation()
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
  const acts = base === undefined && (!ignoreSpace || diff.untracked)
  const picture = isPicture(diff.path)
  return (
    <>
      {picture && <Pictures target={target} path={diff.path} base={base} version={diff} />}
      {diff.binary && !picture && <p className="text-[13.5px] text-faint">{t('review.binary')}</p>}
      {!diff.binary && !picture && diff.hunks.length === 0 && (
        <p className="text-[13.5px] text-faint">{t('review.noDifference')}</p>
      )}
      {!acts && base === undefined && diff.hunks.length > 0 && (
        <p className="pb-3 text-[12.5px] text-faint">{t('review.spacesIgnored')}</p>
      )}
      {parts.map(({ gap, hunk }) =>
        gap ? (
          <Unchanged key={`gap ${hunk.header} ${hunk.kept}`} hunk={hunk} path={diff.path} />
        ) : (
          <Chunk
            key={hunk.header + hunk.kept}
            hunk={hunk}
            path={diff.path}
            untracked={diff.untracked}
            busy={busy}
            onKeep={acts ? () => onKeep(hunk) : undefined}
            onUndo={acts ? () => onUndo(hunk) : undefined}
          />
        )
      )}
    </>
  )
}

/** Unchanged lines, folded unless the ⋯ menu says otherwise. */
function Unchanged({ hunk, path }: { hunk: Hunk; path: string }) {
  const { t } = useTranslation()
  const fold = useReviewView((s) => s.fold)
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? !fold
  const Icon = open ? ChevronDownIcon : ChevronRightIcon
  return (
    <div className="mb-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
        className="flex w-full items-center gap-1.5 rounded-md px-2 py-0.5 text-left text-[12.5px] text-faint hover:bg-accent hover:text-foreground"
      >
        <Icon aria-hidden className="size-3.5" />
        {t('review.unchanged', { n: hunk.lines.length })}
      </button>
      {open && (
        <div className="mt-1 overflow-hidden rounded-[9px] border border-border">
          <HunkLines hunk={hunk} path={path} />
        </div>
      )}
    </div>
  )
}
