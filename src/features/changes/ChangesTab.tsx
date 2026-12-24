/**
 * The Changes tab of the right panel: Orca's Source Control for the focused
 * session's folder (its worktree, else the project) or the active project.
 * Branch row with the PR, commit box with the adaptive button (or the Create
 * PR composer), the failure card, Changes and Staged, and the worktree card.
 * A non-repository gets the init offer.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { XIcon } from '../../components/icons'
import type { TFunction } from 'i18next'
import type { ApiError, GitTarget } from '../../lib/api'
import { findSession, onNewChat, panelTarget, repoNames, targetKey, useApp } from '../../stores/app'
import { TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert'
import { canCreatePr, createPrHint, decide, menuItems, type ScmInput } from '../scm/decision'
import { hintText } from '../scm/labels'
import { isOpen, useScm } from '../scm/useScm'
import { CommitBox } from '../scm/CommitBox'
import { ScmFiles } from '../scm/ScmFiles'
import { Checks } from '../scm/Checks'
import { PrComposer } from '../scm/PrComposer'
import { BranchRow, FailureCard } from '../scm/ScmParts'
import { StackMap } from '../scm/StackMap'
import { RepoChanges } from '../scm/RepoChanges'
import { ConfirmDialog } from '../scm/ConfirmDialog'
import { WorktreeCard } from './WorktreeCard'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'

/** Small bordered button used for Init and Abort. */
const BUTTON =
  'rounded-[7px] border border-input bg-default px-2.5 py-1 text-[13px] text-foreground disabled:opacity-40'

const NO_NAMES: string[] = []

/** The tab for whatever the panel follows. */
export function ChangesTab() {
  const target = useApp(useShallow(panelTarget))
  const names = useApp(useShallow((s) => (target ? repoNames(s, target) : NO_NAMES)))
  if (!target) {
    return null
  }
  // Keyed, so the commit message belongs to one target.
  return names.length > 0 ? (
    <RepoChanges
      key={targetKey(target)}
      target={target}
      names={names}
      one={(repo) => <Changes key={repo.repo} target={repo} />}
    />
  ) : (
    <Changes key={targetKey(target)} target={target} />
  )
}

/** The tab's content for one target. */
function Changes({ target }: { target: GitTarget }) {
  const { t } = useTranslation()
  const key = targetKey(target)
  const st = useApp((s) => s.git[key])
  const error = useApp((s) => s.gitOutput[key])
  const sessionId = 'sessionId' in target ? target.sessionId : null
  const session = useApp((s) => (sessionId ? findSession(s, sessionId) : undefined))
  const projectId = session?.projectId ?? ('projectId' in target ? target.projectId : null)
  const { refreshGit, initGit, openReview, openPreview, openGraph, showPr, endMerge } = useApp(
    useShallow((s) => ({
      refreshGit: s.refreshGit,
      initGit: s.initGit,
      openReview: s.openReview,
      openPreview: s.openPreview,
      openGraph: s.openGraph,
      showPr: s.showPr,
      endMerge: s.endMerge
    }))
  )
  const besideNew = useApp(onNewChat)
  const [message, setMessage] = useState('')
  const repo = st === undefined || st === 'loading' ? null : st
  const scm = useScm(target, repo, message, setMessage, session)
  // The scroller as state: the windowed file list needs it once it is attached.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)

  useEffect(() => void refreshGit(target), [key]) // oxlint-disable-line react-hooks/exhaustive-deps

  if ((st === undefined || st === 'loading') && error) {
    return <GitError text={errorText(error, t)} target={target} />
  }
  if (st === undefined || st === 'loading') {
    return <DelayedLoadingStatus label={t('changes.loading')} className="px-3.5 py-2" />
  }
  if (st === null) {
    return (
      <div className="m-3 flex flex-col gap-2.5 rounded-[10px] border border-dashed border-input p-3 text-[13px] text-muted-foreground">
        {/* A new chat beside it says so itself, with the button. */}
        {t(besideNew ? 'changes.noGitHere' : 'changes.notRepo')}
        {projectId && !target.repo && !besideNew && (
          <button
            type="button"
            disabled={scm.busy !== null}
            onClick={() => void scm.run('files', () => initGit(projectId))}
            className={`${BUTTON} self-start`}
          >
            {t('changes.init')}
          </button>
        )}
      </div>
    )
  }

  const conflicts = st.files.filter((f) => f.code === 'U').length
  const input: ScmInput = {
    staged: st.files.filter((f) => f.index).length,
    stageable: st.files.some((f) => f.work),
    conflicts: conflicts > 0,
    message: message.trim() !== '',
    busy: scm.busy === 'files' ? null : scm.busy,
    branch: st.branch,
    upstream: st.upstream,
    ahead: st.ahead,
    behind: st.behind,
    patchEquivalent: st.behindPatchEquivalent ?? false,
    pr: scm.pr,
    prLoading: scm.prLoading,
    base: scm.base,
    headPushed: st.headPushed ?? false,
    hasCommits: st.hasCommits,
    canWrite: !!session && session.status !== 'running'
  }
  const decided = decide(input)
  // Staging or discarding files holds the button too, with its usual label.
  const primary =
    scm.busy === 'files' ? { ...decided, disabled: true, reason: 'inProgress' as const } : decided
  const hint = createPrHint(input)
  const waits = scm.busy ? t('scm.reason.inProgress') : hint && hintText(t, hint)
  const dismiss = () =>
    useApp.setState((s) => {
      const rest = { ...s.gitOutput }
      delete rest[key]
      return { gitOutput: rest }
    })

  return (
    <div ref={setScroller} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <BranchRow
        st={st}
        pr={scm.pr}
        onPr={(number) => showPr(target, number)}
        onGraph={() => openGraph(target)}
        onCreate={canCreatePr(input) && !scm.prLoading ? () => scm.act('createPr') : undefined}
        waits={waits}
        step={scm.step}
      />
      {scm.pr && isOpen(scm.pr) && (
        <>
          <Checks
            key={scm.pr.number}
            target={target}
            pr={scm.pr}
            onChange={() => void scm.loadPr()}
          />
          <StackMap target={target} pr={scm.pr} onChange={() => void scm.loadPr()} />
        </>
      )}
      {st.merging && (
        <Alert variant="warning" className="mx-3 my-1.5 w-auto gap-y-2 text-[13px]">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle className="line-clamp-none">
            {t('changes.merging', {
              from: st.merging,
              into: st.branch ?? t('changes.detached')
            })}
          </AlertTitle>
          {conflicts > 0 && (
            <AlertDescription className="text-[13px]">
              {t('changes.conflicts', { count: conflicts })}
            </AlertDescription>
          )}
          <div className="col-start-2 flex gap-1.5">
            {conflicts > 0 && (
              <button
                type="button"
                onClick={() => void openReview(target)}
                className="rounded-[7px] bg-primary px-2.5 py-1 text-[13px] font-semibold text-primary-foreground"
              >
                {t('changes.resolve')}
              </button>
            )}
            <button
              type="button"
              disabled={scm.busy !== null}
              onClick={() => void scm.run('files', () => endMerge(target, true))}
              className={BUTTON}
            >
              {t('changes.abortMerge')}
            </button>
          </div>
        </Alert>
      )}
      {scm.composer ? (
        <PrComposer target={target} st={st} session={session} scm={scm} />
      ) : (
        <CommitBox
          message={message}
          setMessage={setMessage}
          session={session}
          staged={input.staged}
          upstream={st.upstream}
          primary={primary}
          items={menuItems(input, primary)}
          busy={scm.busy !== null}
          act={scm.act}
          repo={target.repo}
        />
      )}
      {error && !scm.step && (
        <FailureCard
          op={scm.lastOp}
          text={errorText(error, t)}
          onDismiss={dismiss}
          onRetry={scm.canRetry && !waits ? () => scm.act('createPr') : undefined}
          fix={{ target, message }}
        />
      )}
      {st.files.length > 0 ? (
        <ScmFiles
          files={st.files}
          scrollElement={scroller}
          busy={scm.busy !== null}
          onOpen={(f) =>
            // A conflicted file opens the Review screen's conflict view; the rest preview here.
            f.code === 'U'
              ? void openReview(target, f.path)
              : openPreview(target, f.path, { changes: true })
          }
          onPaths={scm.paths}
          ask={scm.setConfirm}
          onReview={() => void openReview(target)}
        />
      ) : (
        <p className="px-3.5 py-1 text-[13px] text-faint">{t('changes.noChanges')}</p>
      )}
      <ConfirmDialog confirm={scm.confirm} onClose={() => scm.setConfirm(null)} />
      {sessionId && <WorktreeCard sessionId={sessionId} />}
    </div>
  )
}

/** Git's or the CLI's own text for a failure, else the translated message. */
export function errorText(error: ApiError, t: TFunction): string {
  const own = (error.code === 'git.failed' || error.code === 'cli.failed') && error.message
  return own || t(`errors.${error.code}`)
}

/** Git's last error for the target, dismissable. */
export function GitError({ text, target }: { text: string; target: GitTarget }) {
  const { t } = useTranslation()
  const key = targetKey(target)
  return (
    <div className="mx-3 mt-2.5 flex gap-2 rounded-md border border-red/40 bg-red/5 p-2 font-mono text-[12px] whitespace-pre-wrap text-red">
      <span className="min-w-0 flex-1 break-words">{text}</span>
      <button
        type="button"
        aria-label={t('changes.dismiss')}
        onClick={() =>
          useApp.setState((s) => {
            const rest = { ...s.gitOutput }
            delete rest[key]
            return { gitOutput: rest }
          })
        }
        className="self-start text-faint hover:text-foreground"
      >
        <XIcon />
      </button>
    </div>
  )
}
