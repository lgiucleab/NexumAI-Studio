/**
 * The Review screen: the changed files on the left, the selected file's
 * chunks on the right with Keep / Unkeep / Undo, and comments on lines that
 * go to the chat as one prompt. Kept means staged in git.
 */
import { Button } from '@/components/ui/button'
import { Tip } from '@/components/ui/tooltip'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '../../components/ui/dialog'
import { CheckIcon, XIcon } from '../../components/icons'
import { GitError, errorText } from '../changes/ChangesTab'
import { ConflictView } from './ConflictView'
import { CompareMenu } from './CompareMenu'
import { FileChanges } from './FileChanges'
import { ViewMenu } from './ViewMenu'
import { cn } from '../../lib/cn'
import { findSession, targetKey, useApp } from '../../stores/app'

const BTN =
  'rounded-[7px] border border-input bg-default px-2.5 py-0.5 text-[13px] disabled:opacity-40'

/** A file in the list; a comparison knows nothing of what is kept. */
type Listed = { path: string; code: string; staged?: boolean; unstaged?: boolean }

/** Focuses the change `by` steps from the focused one, round the ends. */
function goToChange(main: HTMLElement, by: 1 | -1): void {
  const all = [...main.querySelectorAll<HTMLElement>('[data-change]')]
  const at = all.findIndex((c) => c.contains(document.activeElement))
  const next = at === -1 ? (by === 1 ? 0 : all.length - 1) : (at + by + all.length) % all.length
  all[next]?.focus({ preventScroll: true })
  all[next]?.scrollIntoView?.({ block: 'start' })
}

/** The whole screen; renders nothing when no review is open. */
export function ReviewScreen() {
  const { t } = useTranslation()
  const review = useApp((s) => s.review)
  const st = useApp((s) => {
    const st = s.review && s.git[targetKey(s.review.target)]
    return st && st !== 'loading' ? st : undefined
  })
  const files = st?.files
  const resolveConflict = useApp((s) => s.resolveConflict)
  const restartConflicts = useApp((s) => s.restartConflicts)
  const markResolved = useApp((s) => s.markResolved)
  const endMerge = useApp((s) => s.endMerge)
  const select = useApp((s) => s.selectReviewFile)
  const close = useApp((s) => s.closeReview)
  const reviewWholeFile = useApp((s) => s.reviewWholeFile)
  const reviewChunk = useApp((s) => s.reviewChunk)
  // What the Undo dialog would revert: one chunk's patch, or the whole file.
  const [undo, setUndo] = useState<{ patch: string } | 'file' | null>(null)
  // One git action at a time: a second click on a stale patch would fail.
  const [busy, setBusy] = useState(false)
  const error = useApp((s) => (s.review ? s.gitOutput[targetKey(s.review.target)] : undefined))
  const main = useRef<HTMLElement>(null)
  useEffect(() => {
    /** F7 goes to the next change, Shift+F7 back. */
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F7' && main.current) {
        e.preventDefault()
        goToChange(main.current, e.shiftKey ? -1 : 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (!review) {
    return null
  }
  /** Runs one action, locking the buttons until it ends. */
  const run = (action: () => Promise<void>) => {
    setBusy(true)
    void action().finally(() => setBusy(false))
  }
  const diff = review.diff
  const left = diff?.hunks.filter((h) => !h.kept).length ?? 0
  const conflict = review.conflict
  const unresolved = files?.filter((f) => f.code === 'U').length ?? 0
  // Conflicted files first: they are what a merge is waiting on.
  const compare = review.compare
  const listed: Listed[] =
    compare?.files ?? [...(files ?? [])].sort((a, b) => +(b.code === 'U') - +(a.code === 'U'))
  const into = st?.branch ?? t('changes.detached')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {st?.merging && (
        <div className="flex items-center gap-2 border-b border-border bg-warn-bg py-1.5 pr-[calc(1rem+var(--wc))] pl-4 text-[13px]">
          <b className="text-warn-text">{t('review.merging', { from: st.merging, into })}</b>
          {unresolved > 0 && (
            <span className="text-muted-foreground">
              {t('review.conflictsLeft', { count: unresolved })}
            </span>
          )}
          <AskToResolve merging={st.merging} into={into} />
          <div className="ml-auto flex gap-2">
            <Button
              type="button"
              disabled={busy}
              variant="outline"
              size="sm"
              onClick={() => run(() => endMerge(review.target, true))}
            >
              {t('review.abortMerge')}
            </Button>
            <Button
              type="button"
              disabled={busy || unresolved > 0}
              onClick={() => run(() => endMerge(review.target, false))}
              variant="default"
              size="sm"
            >
              {t('review.finishMerge')}
            </Button>
          </div>
        </div>
      )}
      <header className="flex items-center gap-2 border-b border-border py-2 pr-[calc(1rem+var(--wc))] pl-4">
        <h1 className="text-[14px] font-semibold">{t('review.title')}</h1>
        {review.path && <span className="truncate font-mono text-[13px]">{review.path}</span>}
        {diff && diff.hunks.length > 0 && !compare && (
          <span className="text-[12.5px] text-faint">
            {left ? t('review.chunksLeft', { count: left }) : t('review.allKept')}
          </span>
        )}
        {!st?.merging && <CompareMenu target={review.target} />}
        <div className="ml-auto flex items-center gap-2">
          {diff && diff.hunks.length > 0 && (
            <>
              {([-1, 1] as const).map((by) => {
                const label = t(by === 1 ? 'review.nextChange' : 'review.previousChange')
                const Icon = by === 1 ? ArrowDownIcon : ArrowUpIcon
                return (
                  <Tip key={by} label={`${label} (${by === 1 ? 'F7' : 'Shift+F7'})`}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={label}
                      onClick={() => main.current && goToChange(main.current, by)}
                    >
                      <Icon aria-hidden />
                    </Button>
                  </Tip>
                )
              })}
            </>
          )}
          {diff && <ViewMenu />}
          {conflict && (
            <>
              <Button
                type="button"
                disabled={busy}
                variant="outline"
                size="sm"
                onClick={() => run(restartConflicts)}
              >
                {t('review.startOver')}
              </Button>
              {/* For a file fixed by hand or by a chat, or with example markers in it. */}
              <Button
                type="button"
                disabled={busy}
                variant="outline"
                size="sm"
                onClick={() => run(markResolved)}
              >
                {t('review.markResolved')}
              </Button>
            </>
          )}
          {review.path && !conflict && !compare && (
            <>
              <Button
                type="button"
                disabled={busy}
                variant="outline"
                size="sm"
                onClick={() => setUndo('file')}
              >
                {t('review.undoFile')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => run(() => reviewWholeFile(false))}
              >
                {t('review.keepFile')}
              </Button>
            </>
          )}
          <Button type="button" variant="outline" size="sm" onClick={close}>
            <XIcon />
            {t('review.close')}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <nav className="w-60 shrink-0 overflow-y-auto border-r border-border py-2">
          <div className="px-3.5 pb-1 text-[12px] uppercase text-faint">{t('review.files')}</div>
          {listed.map((f) => (
            <button
              key={f.path}
              type="button"
              title={f.path}
              onClick={() => void select(f.path)}
              className={cn(
                'flex w-full items-center gap-2 px-3.5 py-1 text-left text-[13.5px]',
                f.path === review.path && 'bg-default'
              )}
            >
              <span className="truncate font-mono">
                {f.path.slice(f.path.lastIndexOf('/') + 1)}
              </span>
              {(f.code === '?' || f.code === 'A') && (
                <span className="text-[12px] text-green">{t('review.new')}</span>
              )}
              {f.code === 'U' && (
                <span
                  aria-label={t('changes.status.U')}
                  className="ml-auto font-mono text-[12px] text-primary"
                >
                  {f.code}
                </span>
              )}
              {f.code !== 'U' && f.staged && !f.unstaged && (
                <span role="img" aria-label={t('review.kept')} className="ml-auto text-green">
                  <CheckIcon />
                </span>
              )}
            </button>
          ))}
        </nav>

        <main ref={main} className="min-w-0 flex-1 overflow-y-auto p-4">
          {(compare?.files ?? files)?.length === 0 ? (
            <p className="text-[13.5px] text-faint">
              {t(compare ? 'review.noDifference' : 'review.noChanges')}
            </p>
          ) : !review.path ? (
            <p className="text-[13.5px] text-faint">{t('review.pick')}</p>
          ) : conflict ? (
            <ConflictView
              conflict={conflict}
              ours={into}
              theirs={st?.merging ?? ''}
              busy={busy}
              onResolve={(index, side) => run(() => resolveConflict(index, side))}
            />
          ) : (
            diff && (
              <FileChanges
                key={diff.path}
                target={review.target}
                diff={diff}
                base={compare?.base}
                busy={busy}
                onKeep={(h) =>
                  run(() =>
                    diff.untracked
                      ? reviewWholeFile(false)
                      : reviewChunk(h.patch, h.kept ? 'unkeep' : 'keep')
                  )
                }
                onUndo={(h) => setUndo(diff.untracked ? 'file' : { patch: h.patch })}
              />
            )
          )}
        </main>
      </div>

      {error && <GitError text={errorText(error, t)} target={review.target} />}
      <CommentsBar />

      <Dialog open={undo !== null} onOpenChange={(o) => !o && setUndo(null)}>
        <DialogContent>
          <DialogTitle>{t('review.undoTitle')}</DialogTitle>
          <DialogDescription>
            {t(undo === 'file' ? 'review.undoFileBody' : 'review.undoChunkBody')}
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <DialogClose className={BTN}>{t('review.cancel')}</DialogClose>
            <button
              type="button"
              onClick={() => {
                const u = undo
                if (u) {
                  run(() => (u === 'file' ? reviewWholeFile(true) : reviewChunk(u.patch, 'undo')))
                }
                setUndo(null)
              }}
              className="rounded-[7px] bg-red px-3 py-1 text-[13px] font-semibold text-background"
            >
              {t('review.undoConfirm')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** The bar under the review: comment count, Discard, and Send to the chat. */
function CommentsBar() {
  const { t } = useTranslation()
  const target = useApp((s) => s.review?.target)
  const comments = useApp((s) => (target ? s.reviewComments[targetKey(target)] : undefined))
  const title = useApp((s) =>
    target && 'sessionId' in target ? findSession(s, target.sessionId)?.title : undefined
  )
  const discard = useApp((s) => s.discardComments)
  const send = useApp((s) => s.sendComments)
  if (!comments?.length) {
    return null
  }
  return (
    <footer className="flex items-center gap-3 border-t border-border px-4 py-2 text-[13.5px]">
      <span>{t('review.comments', { count: comments.length })}</span>
      <div className="ml-auto flex items-center gap-2">
        {title === undefined && (
          <span className="text-[12.5px] text-faint">{t('review.sendNeedsChat')}</span>
        )}
        <Button type="button" variant="outline" size="sm" onClick={discard}>
          {t('review.discard')}
        </Button>
        {title !== undefined && (
          <Button type="button" onClick={() => void send()} variant="default" size="sm">
            {t('review.send', { title })}
          </Button>
        )}
      </div>
    </footer>
  )
}

/** "Ask <chat> to resolve": sends the chat of the merged branch the list of conflicted files. */
function AskToResolve({ merging, into }: { merging: string; into: string }) {
  const { t } = useTranslation()
  const target = useApp((s) => s.review?.target)
  const projectId = target && 'projectId' in target ? target.projectId : undefined
  const session = useApp((s) =>
    Object.values(s.sessions)
      .flat()
      // A side chat shares its main chat's branch; the main chat is the one to ask.
      .find((x) => x.branch === merging && x.projectId === projectId && !x.parentSessionId)
  )
  const folder = useApp((s) => s.projects.find((p) => p.id === projectId)?.path)
  const files = useApp((s) => {
    const st = target && s.git[targetKey(target)]
    return st && st !== 'loading' ? st.files : undefined
  })
  const send = useApp((s) => s.send)
  if (!session || !folder) {
    return null
  }
  const conflicted = (files ?? []).filter((f) => f.code === 'U').map((f) => `- ${f.path}`)
  if (conflicted.length === 0) {
    return null
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() =>
        void send(
          { sessionId: session.id },
          t('review.resolvePrompt', { from: merging, into, folder, files: conflicted.join('\n') })
        )
      }
    >
      {t('review.askResolve', { title: session.title })}
    </Button>
  )
}
