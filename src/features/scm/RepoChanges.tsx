/**
 * Source Control over the several repositories of a task folder (Phase 4 §6.1.8): their
 * changes in one list, one message committed to each, and their pull requests. A chip shows
 * one repository alone, with everything the ordinary panel does.
 * Follows Orca's task folders (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { ChevronRightIcon } from 'lucide-react'
import { Checkbox } from '../../components/ui/checkbox'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import * as api from '../../lib/api'
import type { ChangedFile, GitTarget } from '../../lib/api'
import { cn } from '../../lib/cn'
import { findSession, targetKey, useApp } from '../../stores/app'
import { errorText } from '../changes/ChangesTab'
import { WorktreeCard } from '../changes/WorktreeCard'
import { CommitBox } from './CommitBox'
import type { Primary } from './decision'
import { commitPlan, conflicted, fileKey, type RepoFiles } from './repoCommit'
import { RepoPrs } from './RepoPrs'
import { FileName } from './ScmFiles'
import { FailureCard } from './ScmParts'

/** Nothing on this row's menu: the actions of one repository are in its own view. */
const NO_ITEMS: never[] = []

/** A repository's heading, or one of its files. */
type Row =
  | { kind: 'repo'; key: string; repo: RepoFiles; branch: string | null }
  | { kind: 'file'; key: string; repo: RepoFiles; file: ChangedFile }

/** A row's key; module-level so the windowed list sees one function. */
const rowKey = (r: Row) => r.key

/** The panel. `one` renders the ordinary panel for a single repository. */
export function RepoChanges({
  target,
  names,
  one
}: {
  target: GitTarget
  names: string[]
  one: (repo: GitTarget) => ReactNode
}) {
  const { t } = useTranslation()
  const [shown, setShown] = useState<string | null>(null)
  const git = useApp(useShallow((s) => names.map((repo) => s.git[targetKey({ ...target, repo })])))
  const sessionId = 'sessionId' in target ? target.sessionId : null
  const single = useMemo(
    () => (shown && names.includes(shown) ? { ...target, repo: shown } : null),
    [target, names, shown]
  )
  // Each repository is read with the folder.
  useEffect(() => void useApp.getState().refreshGit(target), [target])
  const count = (i: number) => {
    const st = git[i]
    return (st && st !== 'loading' && st.files.length) || ''
  }
  const chip = (name: string | null, label: string) => (
    <button
      key={label}
      type="button"
      aria-pressed={(single?.repo ?? null) === name}
      onClick={() => setShown(name)}
      className={cn(
        'max-w-40 truncate rounded-full border border-input px-2 py-0.5 text-[13px] text-muted-foreground hover:text-foreground',
        (single?.repo ?? null) === name && 'bg-default text-foreground'
      )}
    >
      {label}
    </button>
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 px-3 pt-1.5 pb-1">
        {chip(null, t('taskRepos.all'))}
        {names.map((n, i) => chip(n, `${n} ${count(i)}`.trim()))}
        {sessionId && <RepoPrs sessionId={sessionId} />}
      </div>
      {single ? one(single) : <AllRepos target={target} names={names} />}
    </div>
  )
}

/** Every repository's changes, and the message committed to those ticked. */
function AllRepos({ target, names }: { target: GitTarget; names: string[] }) {
  const { t } = useTranslation()
  const git = useApp(useShallow((s) => names.map((repo) => s.git[targetKey({ ...target, repo })])))
  const errors = useApp(
    useShallow((s) => names.map((repo) => s.gitOutput[targetKey({ ...target, repo })]))
  )
  const own = useApp((s) => s.gitOutput[targetKey(target)])
  const sessionId = 'sessionId' in target ? target.sessionId : null
  const session = useApp((s) => (sessionId ? findSession(s, sessionId) : undefined))
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  /** Files left out of the commit, and repositories folded. */
  const [left, setLeft] = useState<Set<string>>(() => new Set())
  const [folded, setFolded] = useState<Set<string>>(() => new Set())
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)

  const repos = useMemo(
    () =>
      names.map((name, i) => {
        const st = git[i]
        const read = st && st !== 'loading' ? st : null
        return { name, files: read?.files ?? [], branch: read?.branch ?? null }
      }),
    [names, git]
  )
  const { staged, commits } = commitPlan(repos, left)
  const conflicts = repos.some((r) => r.files.some(conflicted))
  const rows = repos
    .filter((r) => r.files.length > 0)
    .flatMap((repo): Row[] => [
      { kind: 'repo', key: repo.name, repo, branch: repo.branch },
      ...(folded.has(repo.name)
        ? []
        : repo.files.map((file) => ({
            kind: 'file' as const,
            key: fileKey(repo.name, file.path),
            repo,
            file
          })))
    ])

  /** Ticks or unticks files. */
  const tick = (keys: string[], on: boolean) =>
    setLeft((old) => {
      const next = new Set(old)
      for (const k of keys) {
        if (on) {
          next.delete(k)
        } else {
          next.add(k)
        }
      }
      return next
    })

  /** Commits to each repository in turn; the ones that fail keep the message and say why. */
  async function commit() {
    setBusy(true)
    let failed = false
    for (const { name, stage } of commits) {
      const repo = { ...target, repo: name }
      const ok = await useApp.getState().gitRun(repo, async () => {
        if (stage.length > 0) {
          await api.scmPaths('stage', repo, stage)
        }
        try {
          await api.scmCommit(repo, message, false)
        } catch (e) {
          // As it was: something left staged would change what the next commit takes.
          if (stage.length > 0) {
            await api.scmPaths('unstage', repo, stage).catch(() => undefined)
          }
          throw e
        }
      })
      failed ||= !ok
    }
    setBusy(false)
    if (!failed) {
      setMessage('')
    }
  }

  const primary: Primary = busy
    ? { kind: 'commit', disabled: true, reason: 'committing' }
    : {
        kind: 'commit',
        disabled: commits.length === 0 || !message.trim(),
        reason:
          commits.length === 0
            ? conflicts
              ? 'conflicts'
              : 'upToDate'
            : message.trim()
              ? 'commitStaged'
              : 'enterMessage'
      }
  const dismiss = (key: string) =>
    useApp.setState((s) => {
      const { [key]: _gone, ...gitOutput } = s.gitOutput
      return { gitOutput }
    })

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-1.5">
      {staged && <p className="px-3.5 py-1 text-[13px] text-faint">{t('taskRepos.stagedOnly')}</p>}
      {rows.length === 0 ? (
        <p className="px-3.5 py-1 text-[13px] text-faint">{t('changes.noChanges')}</p>
      ) : (
        <div
          ref={setScroller}
          role="list"
          className="flex shrink flex-col overflow-y-auto"
          style={{ minHeight: Math.min(rows.length, 4) * 28 }}
        >
          <VirtualizedList
            rows={rows}
            getRowKey={rowKey}
            scrollElement={scroller}
            estimateRowHeightPx={28}
            renderRow={(r) => (
              <div
                role="listitem"
                key={r.key}
                className="flex h-7 items-center gap-2 pl-3 hover:bg-default"
              >
                {r.kind === 'repo' ? (
                  <RepoRowBody
                    row={r}
                    staged={staged}
                    left={left}
                    folded={folded.has(r.repo.name)}
                    onFold={() => setFolded(toggled(folded, r.repo.name))}
                    onTick={tick}
                  />
                ) : (
                  <>
                    <Checkbox
                      size="sm"
                      aria-label={r.key}
                      checked={staged ? !!r.file.index && !left.has(r.key) : !left.has(r.key)}
                      // Once something is staged, that is what goes: staging is per repository.
                      disabled={busy || staged || r.repo.files.some(conflicted)}
                      onCheckedChange={(on) => tick([r.key], on === true)}
                    />
                    <FileName
                      file={r.file}
                      onOpen={() => {
                        const repo = { ...target, repo: r.repo.name }
                        const app = useApp.getState()
                        if (conflicted(r.file)) {
                          void app.openReview(repo, r.file.path)
                        } else {
                          app.openPreview(repo, r.file.path, { changes: true })
                        }
                      }}
                    />
                  </>
                )}
              </div>
            )}
          />
        </div>
      )}
      <CommitBox
        message={message}
        setMessage={setMessage}
        session={session}
        ticked={commits.length}
        canWrite={false}
        write={() => (session ? useApp.getState().writeMessage(session.id) : Promise.resolve(null))}
        upstream={null}
        primary={primary}
        items={NO_ITEMS}
        busy={busy}
        act={() => void commit()}
        label={commits.length > 1 ? t('taskRepos.commit', { n: commits.length }) : undefined}
      />
      {own && (
        <FailureCard
          op={null}
          text={errorText(own, t)}
          onDismiss={() => dismiss(targetKey(target))}
        />
      )}
      {names.map((repo, i) => {
        const error = errors[i]
        return (
          error && (
            <FailureCard
              key={repo}
              repo={repo}
              op="commit"
              text={errorText(error, t)}
              onDismiss={() => dismiss(targetKey({ ...target, repo }))}
              fix={{ target: { ...target, repo }, message }}
            />
          )
        )
      })}
      {sessionId && (
        <div className="mx-3 my-1.5 flex-none">
          <WorktreeCard sessionId={sessionId} />
        </div>
      )}
    </div>
  )
}

/** `set` with `key` added, or removed when it was there. */
function toggled(set: Set<string>, key: string): Set<string> {
  const next = new Set(set)
  if (!next.delete(key)) {
    next.add(key)
  }
  return next
}

/** "☑ ⌄ api · nexum/checkout": ticks or folds a repository's files. */
function RepoRowBody(p: {
  row: Extract<Row, { kind: 'repo' }>
  staged: boolean
  left: Set<string>
  folded: boolean
  onFold: () => void
  onTick: (keys: string[], on: boolean) => void
}) {
  const { t } = useTranslation()
  const { name, files } = p.row.repo
  const takes = files.filter((f) => !p.staged || f.index).map((f) => fileKey(name, f.path))
  const on = takes.filter((k) => !p.left.has(k)).length
  const stuck = files.some(conflicted)
  return (
    <>
      <Checkbox
        size="sm"
        aria-label={name}
        checked={stuck || on === 0 ? false : on === takes.length || 'indeterminate'}
        disabled={stuck || takes.length === 0}
        onCheckedChange={(v) => p.onTick(takes, v === true)}
      />
      <button
        type="button"
        aria-expanded={!p.folded}
        onClick={p.onFold}
        className="flex min-w-0 flex-1 items-center gap-1 pr-3 text-left text-[13px] font-semibold text-muted-foreground"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn('size-3.5 shrink-0 transition-transform', !p.folded && 'rotate-90')}
        />
        <span className="truncate">{[name, p.row.branch].filter(Boolean).join(' · ')}</span>
        {stuck && (
          <span className="flex-none font-normal text-caution">{t('taskRepos.conflicts')}</span>
        )}
      </button>
    </>
  )
}
