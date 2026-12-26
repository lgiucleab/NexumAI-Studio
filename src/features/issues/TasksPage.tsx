/**
 * The Tasks rail page (Phase 4 §6.7.2, after Orca's `components/task-page`): open issues and
 * pull requests of GitHub, GitLab, Linear and Jira, and GitHub Projects as boards. A row opens
 * the issue beside the list; "Start work" opens a new worktree's draft linked to it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ListTodo, RefreshCw } from 'lucide-react'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner'
import { issuesList, openLink, type Issue, type IssueSource } from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { useApp } from '../../stores/app'
import {
  FilterPills,
  RailPage,
  RailPageHeader,
  RailPageSearch,
  RailPageToolbar
} from '../rail/RailPage'
import { Segmented } from '../settings/rows'
import { IssueDrawer } from './IssueDrawer'
import { NewIssueDialog } from './NewIssueDialog'
import { Failure, Pick, Work } from './parts'
import { ProjectsBoard } from './ProjectsBoard'
import { useReply } from './useReply'
import { lastSource, setLastSource, ISSUE_SOURCES, startWork } from './work'

/** What a service's page lists. */
type Kind = 'issues' | 'pulls' | 'projects'
const KINDS: Record<IssueSource, Kind[]> = {
  github: ['issues', 'pulls', 'projects'],
  gitlab: ['issues', 'pulls'],
  linear: ['issues'],
  jira: ['issues']
}
/** How long typing must pause before the service is asked. */
const PAUSE_MS = 350
const LIMIT = 50

/** The page. */
export function TasksPage() {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const active = useApp((s) => s.activeProject)
  const [picked, setPicked] = useState(active)
  const projectId = projects.find((p) => p.id === picked)?.id ?? projects[0]?.id
  const [source, setSource] = useState(lastSource)
  const [chosen, setKind] = useState<Kind>('issues')
  const kind = KINDS[source].includes(chosen) ? chosen : 'issues'
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [text])
  const [mine, setMine] = useState(false)
  const [creating, setCreating] = useState(false)
  const [opened, setOpened] = useState<Issue | null>(null)
  const [version, setVersion] = useState(0)
  const kindName = (k: Kind) =>
    t(k === 'pulls' && source === 'gitlab' ? 'issues.kinds.merges' : `issues.kinds.${k}`)
  const listed = kind !== 'projects'
  return (
    <RailPage
      label={t('rail.pages.tasks')}
      header={
        <RailPageHeader
          title={t('rail.pages.tasks')}
          actions={
            projectId && (
              <>
                <Button
                  variant="ghost-muted"
                  size="icon-sm"
                  aria-label={t('issues.refresh')}
                  title={t('issues.refresh')}
                  onClick={() => setVersion((v) => v + 1)}
                >
                  <RefreshCw className="size-3.5" />
                </Button>
                <Pick
                  label={t('issues.project')}
                  value={projectId}
                  options={projects.map((p) => ({ value: p.id, label: p.name }))}
                  onChange={setPicked}
                />
                <Button size="sm" onClick={() => setCreating(true)}>
                  {t('issues.new')}
                </Button>
              </>
            )
          }
        />
      }
      toolbar={
        projectId && (
          <RailPageToolbar>
            <Segmented
              label={t('issues.source')}
              value={source}
              options={ISSUE_SOURCES.map((s) => ({ value: s, label: t(`issues.sources.${s}`) }))}
              onChange={(s) => {
                setSource(s)
                setLastSource(s)
              }}
            />
            {KINDS[source].length > 1 && (
              <FilterPills
                label={t('issues.kind')}
                value={kind}
                options={KINDS[source].map((k) => ({ value: k, label: kindName(k) }))}
                onChange={setKind}
              />
            )}
            {listed && (
              <div className="ml-auto flex items-center gap-2">
                <FilterPills
                  label={t('rail.filters.label')}
                  value={mine ? 'mine' : 'all'}
                  options={[
                    { value: 'all', label: t('rail.filters.all') },
                    { value: 'mine', label: t('issues.mine') }
                  ]}
                  onChange={(v) => setMine(v === 'mine')}
                />
                <RailPageSearch label={t('issues.search')} value={text} onChange={setText} />
              </div>
            )}
          </RailPageToolbar>
        )
      }
    >
      {!projectId ? (
        <EmptyState
          icon={ListTodo}
          title={t('issues.noProject')}
          description={t('issues.noProjectBody')}
        >
          <Button size="sm" onClick={() => void useApp.getState().addProject()}>
            {t('sidebar.addProject')}
          </Button>
        </EmptyState>
      ) : listed ? (
        <List
          // A new service, project or refresh starts from nothing; a new search keeps its place.
          key={`${source} ${kind} ${projectId}`}
          version={version}
          {...{ source, projectId, query, mine }}
          pulls={kind === 'pulls'}
          onOpen={setOpened}
        />
      ) : (
        <ProjectsBoard key={projectId} projectId={projectId} version={version} />
      )}
      {opened && projectId && (
        <IssueDrawer
          {...{ source, projectId }}
          issue={opened}
          onChanged={() => setVersion((v) => v + 1)}
          onClose={() => setOpened(null)}
        />
      )}
      {creating && projectId && (
        <NewIssueDialog
          {...{ source, projectId }}
          onClose={() => setCreating(false)}
          onCreated={(issue) => {
            setCreating(false)
            setKind('issues')
            setVersion((v) => v + 1)
            setOpened(issue)
          }}
        />
      )}
    </RailPage>
  )
}

/** The rows of one service and kind. */
function List({
  source,
  projectId,
  query,
  mine,
  pulls,
  version,
  onOpen
}: {
  source: IssueSource
  projectId: string
  query: string
  mine: boolean
  pulls: boolean
  version: number
  onOpen: (issue: Issue) => void
}) {
  const { t } = useTranslation()
  const { data, error, loading, reload } = useReply(`${mine} ${query}`, () =>
    issuesList(source, projectId, { pulls, query, mine, limit: LIMIT })
  )
  useEffect(() => {
    if (version > 0) {
      reload()
    }
  }, [version, reload])
  if (error) {
    return <Failure {...{ error, source, projectId }} onRetry={reload} />
  }
  if (!data) {
    return loading && <Loading />
  }
  if (data.length === 0) {
    return (
      <EmptyState
        icon={ListTodo}
        title={t(query ? 'issues.notFound' : 'issues.empty')}
        description={t(query ? 'issues.notFoundBody' : 'issues.emptyBody')}
      />
    )
  }
  /** A pull request of GitHub opens on its own page here; GitLab's opens in the browser. */
  const open = (x: Issue) => {
    if (!pulls) {
      return onOpen(x)
    }
    if (source === 'github') {
      useApp.setState({ activeProject: projectId, screen: 'work' })
      return useApp.getState().showPr({ projectId }, Number(x.id))
    }
    void openLink(x.url)
  }
  return (
    <ul aria-label={t('rail.pages.tasks')} className="text-[13px]">
      {data.map((x) => (
        <li
          key={x.id}
          aria-label={x.title}
          className="flex h-10 items-center gap-4 border-b border-border px-6 hover:bg-accent/40"
        >
          <span className="w-16 flex-none truncate text-faint">{x.label}</span>
          <button
            type="button"
            onClick={() => open(x)}
            className="h-6 min-w-0 truncate text-left hover:underline"
          >
            {x.title}
          </button>
          <span className="flex min-w-0 flex-1 gap-1.5 overflow-hidden">
            {x.state === 'draft' && <Badge variant="outline">{t('issues.states.draft')}</Badge>}
            {x.labels.map((l) => (
              <Badge key={l} variant="outline" className="text-muted-foreground">
                {l}
              </Badge>
            ))}
          </span>
          <span className="w-32 flex-none truncate text-muted-foreground">
            {x.assignee ?? t('issues.nobody')}
          </span>
          <span className="w-16 flex-none text-faint">{timeAgo(x.updatedAt)}</span>
          <span className="flex w-32 flex-none justify-end">
            <Work url={x.url}>
              <Button
                size="xs"
                variant="outline"
                onClick={() => (pulls ? open(x) : void startWork(projectId, x))}
              >
                {t(pulls ? 'issues.review' : 'issues.startWork')}
              </Button>
            </Work>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** While the first answer is on its way. */
export function Loading() {
  const { t } = useTranslation()
  return (
    <div role="status" className="grid flex-1 place-items-center py-10">
      <LoadingSpinner />
      <span className="sr-only">{t('issues.loading')}</span>
    </div>
  )
}
