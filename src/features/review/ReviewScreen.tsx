/**
 * The Review screen: one line on top (how far it is, what it compares with, sending the comments),
 * the changed files on the left, and the selected file with its own buttons and its chunks on the
 * right. Comments on lines go to the chat as one prompt. Kept means staged in git.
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
import { XIcon } from '../../components/icons'
import { GitError, errorText } from '../changes/ChangesTab'
import { ConflictView } from './ConflictView'
import { OtherComments, SendComments } from './CommentsBar'
import { CompareMenu } from './CompareMenu'
import { DiffFind } from './DiffFind'
import { FileChanges } from './FileChanges'
import { ReviewFiles, isKept, type Listed } from './ReviewFiles'
import { ViewMenu } from './ViewMenu'
import type { FileDiff } from '../../lib/api'
import { targetKey, useApp } from '../../stores/app'

/** How often the open file is read again. */
const RELOAD_MS = 5000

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
  const asking = undo !== null || busy
  useEffect(() => {
    /** Shows what an agent changed meanwhile, but never under a comment being written. */
    const reload = () => {
      if (!asking && !main.current?.querySelector('textarea') && !document.hidden) {
        void useApp.getState().reloadReview()
      }
    }
    const timer = setInterval(reload, RELOAD_MS)
    window.addEventListener('focus', reload)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', reload)
    }
  }, [asking])
  if (!review) {
    return null
  }
  /** Runs one action, locking the buttons until it ends. */
  const run = (action: () => Promise<void>) => {
    setBusy(true)
    void action().finally(() => setBusy(false))
  }
  const diff = review.diff
  const conflict = review.conflict
  const unresolved = files?.filter((f) => f.code === 'U').length ?? 0
  // Conflicted files first: they are what a merge is waiting on.
  const compare = review.compare
  const listed: Listed[] =
    compare?.files ?? [...(files ?? [])].sort((a, b) => +(b.code === 'U') - +(a.code === 'U'))
  const left = compare ? 0 : listed.filter((f) => !isKept(f)).length
  const count = listed.length
  const picked = listed.find((f) => f.path === review.path)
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
      <header className="flex items-center gap-2 border-b border-border py-2 pr-[calc(1rem+var(--wc))] pl-4 whitespace-nowrap">
        <h1 className="text-[14px] font-semibold">{t('review.title')}</h1>
        <span className="min-w-0 truncate text-[13px] text-muted-foreground">
          {count > 0 &&
            (compare
              ? t('review.fileCount', { count })
              : left > 0
                ? t('review.progress', { count, left })
                : t('review.progressDone', { count }))}
        </span>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {!st?.merging && <CompareMenu target={review.target} />}
          <ViewMenu target={review.target} />
          <SendComments target={review.target} />
          <Tip label={t('review.close')}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t('review.close')}
              onClick={close}
            >
              <XIcon aria-hidden />
            </Button>
          </Tip>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <ReviewFiles
          target={review.target}
          files={listed}
          compared={!!compare}
          picked={review.path}
          onPick={(path) => void select(path)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {review.path && (
            <div
              role="group"
              aria-label={review.path}
              className="flex items-center gap-2 border-b border-border px-4 py-1.5 whitespace-nowrap"
            >
              <b className="min-w-0 truncate text-[13px] font-medium" title={review.path}>
                {review.path}
              </b>
              {diff && <Lines diff={diff} />}
              <div className="ml-auto flex items-center gap-2">
                {diff && diff.hunks.length > 0 && (
                  <>
                    <DiffFind key={diff.path} diff={diff} main={main} />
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
                {!conflict && !compare && (
                  <>
                    <Button
                      type="button"
                      disabled={busy}
                      variant="ghost"
                      size="sm"
                      onClick={() => setUndo('file')}
                    >
                      {t('review.undoFile')}
                    </Button>
                    {picked && isKept(picked) ? (
                      <span className="text-[13px] text-green">{t('review.kept')}</span>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => run(() => reviewWholeFile(false))}
                      >
                        {t('review.keepFile')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
          <main ref={main} className="min-w-0 flex-1 overflow-y-auto p-4">
            {/* Not while comparing, whose files are others, nor before the changes were read. */}
            {files && !compare && (
              <OtherComments target={review.target} listed={files.map((f) => f.path)} />
            )}
            {(compare?.files ?? files)?.length === 0 ? (
              <p className="text-[14px] text-faint">
                {t(compare ? 'review.noDifference' : 'review.noChanges')}
              </p>
            ) : !review.path ? (
              <p className="text-[14px] text-faint">{t('review.pick')}</p>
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
      </div>

      {error && <GitError text={errorText(error, t)} target={review.target} />}

      <Dialog open={undo !== null} onOpenChange={(o) => !o && setUndo(null)}>
        <DialogContent>
          <DialogTitle>{t('review.undoTitle')}</DialogTitle>
          <DialogDescription>
            {t(undo === 'file' ? 'review.undoFileBody' : 'review.undoChunkBody')}
          </DialogDescription>
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost" size="sm">
                {t('review.cancel')}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              type="button"
              onClick={() => {
                const u = undo
                if (u) {
                  run(() => (u === 'file' ? reviewWholeFile(true) : reviewChunk(u.patch, 'undo')))
                }
                setUndo(null)
              }}
            >
              {t('review.undoConfirm')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** `+12 −4`, for the whole file. */
function Lines({ diff }: { diff: FileDiff }) {
  const { t } = useTranslation()
  const count = (kind: string) =>
    diff.hunks.reduce((n, h) => n + h.lines.filter((l) => l.kind === kind).length, 0)
  const [added, removed] = [count('+'), count('-')]
  return (
    <span className="shrink-0 font-mono text-[12px]">
      {added > 0 && <span className="text-green">{t('sidebar.added', { count: added })}</span>}
      {removed > 0 && (
        <span className="ml-1 text-red-text">{t('sidebar.removed', { count: removed })}</span>
      )}
    </span>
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
