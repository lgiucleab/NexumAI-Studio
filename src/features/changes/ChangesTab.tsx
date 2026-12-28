/**
 * The Changes tab of the right panel, for the focused session's folder (its worktree, else the
 * project) or the active project: the changed files with a check box each, what changed and one
 * button for the next step (or the Create PR form), a failure's card, the pull request, and where
 * the files are, folded. A non-repository gets the init offer.
 */
import { Button } from '@/components/ui/button'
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
import { PublishDialog } from '../scm/PublishDialog'
import { FailureCard, PrCard, StepLine } from '../scm/ScmParts'
import { StackMap } from '../scm/StackMap'
import { RepoChanges } from '../scm/RepoChanges'
import { ConfirmDialog } from '../scm/ConfirmDialog'
import { FilesPlace } from './FilesPlace'
import { WorktreeCard } from './WorktreeCard'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'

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
  const projectName = useApp((s) => s.projects.find((p) => p.id === projectId)?.name ?? '')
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
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            className="self-start"
            disabled={scm.busy !== null}
            onClick={() => void scm.run('files', () => initGit(projectId))}
          >
            {t('changes.init')}
          </Button>
        )}
      </div>
    )
  }

  const conflicts = st.files.filter((f) => f.code === 'U').length
  const input: ScmInput = {
    ticked: scm.ticked,
    unticked: st.files.length > 0 && scm.ticked === 0,
    remote: !st.noRemote,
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
  const primary = scm.busy === 'files' ? { ...decided, disabled: true } : decided
  const pr = scm.pr && isOpen(scm.pr) ? scm.pr : null
  const hint = createPrHint(input)
  const waits = scm.busy ? t('scm.reason.inProgress') : hint && hintText(t, hint)
  const dismiss = () =>
    useApp.setState((s) => {
      const rest = { ...s.gitOutput }
      delete rest[key]
      return { gitOutput: rest }
    })

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      {st.merging && (
        <Alert variant="warning" className="mx-3 my-1.5 w-auto flex-none gap-y-2 text-[13px]">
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
              <Button type="button" onClick={() => void openReview(target)} size="toolbar">
                {t('changes.resolve')}
              </Button>
            )}
            <Button
              type="button"
              disabled={scm.busy !== null}
              onClick={() => void scm.run('files', () => endMerge(target, true))}
              variant="outline"
              size="toolbar"
            >
              {t('changes.abortMerge')}
            </Button>
          </div>
        </Alert>
      )}
      {st.files.length > 0 ? (
        <ScmFiles
          files={st.files}
          busy={scm.busy !== null}
          tick={scm.tickFor}
          onTick={scm.tick}
          onDiscard={scm.discard}
          onOpen={(f) =>
            // A conflicted file opens the Review screen's conflict view; the rest preview here.
            f.code === 'U'
              ? void openReview(target, f.path)
              : openPreview(target, f.path, { changes: true })
          }
          onReview={() => void openReview(target)}
        />
      ) : (
        <p className="px-3 pt-2.5 pb-1 text-[13px] text-faint">{t('changes.noChanges')}</p>
      )}
      {scm.composer ? (
        <PrComposer target={target} st={st} session={session} scm={scm} />
      ) : (
        <CommitBox
          message={message}
          setMessage={setMessage}
          session={session}
          ticked={scm.ticked}
          canWrite={input.canWrite}
          write={scm.write}
          upstream={st.upstream}
          primary={primary}
          items={menuItems(input, primary)}
          busy={scm.busy !== null}
          act={scm.act}
          onDiscardAll={
            st.files.some((f) => f.work)
              ? () =>
                  scm.discard(
                    st.files.map((f) => f.path),
                    ''
                  )
              : undefined
          }
          label={
            primary.kind === 'commitPush' && pr ? t('scm.sendToPr', { n: pr.number }) : undefined
          }
        />
      )}
      <StepLine step={scm.step} />
      {error && !scm.step && (
        <FailureCard
          op={scm.lastOp}
          text={errorText(error, t)}
          onDismiss={dismiss}
          onRetry={scm.canRetry && !waits ? () => scm.act('createPr') : undefined}
          fix={{ target, message }}
        />
      )}
      <PrCard
        pr={scm.pr}
        onPr={(number) => showPr(target, number)}
        onCreate={
          canCreatePr(input) && !scm.prLoading && !scm.composer && primary.kind !== 'createPr'
            ? () => scm.act('createPr')
            : undefined
        }
        waits={waits}
      />
      {pr && (
        <>
          <Checks key={pr.number} target={target} pr={pr} onChange={() => void scm.loadPr()} />
          <StackMap target={target} pr={pr} onChange={() => void scm.loadPr()} />
        </>
      )}
      {session && !session.worktreePath && <WorktreeCard sessionId={session.id} />}
      <FilesPlace st={st} session={session} onGraph={() => openGraph(target)} />
      {scm.publishing && (
        <PublishDialog
          target={target}
          project={projectName}
          run={scm.run}
          onClose={() => scm.setPublishing(false)}
        />
      )}
      <ConfirmDialog confirm={scm.confirm} onClose={() => scm.setConfirm(null)} />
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
        className="-m-1 grid size-6 flex-none place-items-center rounded text-faint hover:text-foreground"
      >
        <XIcon />
      </button>
    </div>
  )
}
