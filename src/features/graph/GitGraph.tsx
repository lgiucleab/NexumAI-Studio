/**
 * The Git graph (Phase 4 §6.4.6): every commit with its branches and tags, what the picked one
 * changed, and what can be done from it. A tab, opened from the top of Changes.
 */
import { RefreshCwIcon } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import { Tip } from '../../components/ui/tooltip'
import * as api from '../../lib/api'
import type {
  ApiError,
  CommitDetails,
  GitTarget,
  Graph,
  GraphAction,
  GraphCommit
} from '../../lib/api'
import { cn } from '../../lib/cn'
import { timeAgo } from '../../lib/format'
import { findSession, targetKey, useApp } from '../../stores/app'
import { errorText } from '../changes/ChangesTab'
import { act, short } from './actions'
import { BranchDialog } from './BranchDialog'
import '../chat/chart.css'
import { GraphLines, laneColor, ROW } from './GraphLines'
import { lanes, type Row } from './lanes'

/** How many commits are read at first, and more each time. */
const PAGE = 200

/** One thing to do from a commit; `null` draws a line between two. */
type Choice = { label: string; onPick: () => void; busy?: boolean } | null

/** The tab. */
export function GitGraph({ target }: { target: GitTarget }) {
  const { t } = useTranslation()
  const [all, setAll] = useState(true)
  const [count, setCount] = useState(PAGE)
  const [graph, setGraph] = useState<Graph | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [naming, setNaming] = useState<GraphCommit | null>(null)
  const [busy, setBusy] = useState(false)
  const place = useApp((s) => {
    const id =
      'sessionId' in target ? findSession(s, target.sessionId)?.projectId : target.projectId
    return target.repo ?? s.projects.find((p) => p.id === id)?.name
  })
  // A commit, a pull or a switch made elsewhere shows here too.
  const seen = useApp((s) => {
    const st = s.git[targetKey(target)]
    return st && st !== 'loading' ? `${st.branch} ${st.ahead} ${st.behind} ${st.merging}` : ''
  })
  const load = useCallback(async () => {
    try {
      setGraph(await api.graphLog(target, all, count))
      setError(null)
    } catch (e) {
      setError(e as ApiError)
    }
  }, [target, all, count])
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [load, seen])
  const rows = useMemo(() => lanes(graph?.commits ?? []), [graph])
  const commit = graph?.commits.find((c) => c.id === picked)

  /** Runs an action, then reads the graph again. */
  const run = async (from: GraphCommit, action: GraphAction) => {
    setBusy(true)
    const went = await act(t, target, from, action)
    setBusy(false)
    await load()
    return went
  }
  /** What can be done from `c`: to go to a branch on it first, as a bare commit has none. */
  const choices = (c: GraphCommit): Choice[] => [
    ...c.refs
      .filter((r) => r.kind === 'branch')
      .map(({ name }) => ({
        label: t('graph.switchTo', { name }),
        onPick: () => void run(c, { kind: 'switch', name }),
        busy
      })),
    { label: t('graph.checkOut'), onPick: () => void run(c, { kind: 'checkOut' }), busy },
    { label: t('graph.branchHere'), onPick: () => setNaming(c), busy },
    { label: t('graph.cherryPick'), onPick: () => void run(c, { kind: 'cherryPick' }), busy },
    { label: t('graph.revert'), onPick: () => void run(c, { kind: 'revert' }), busy },
    null,
    { label: t('graph.copyId'), onPick: () => void navigator.clipboard.writeText(c.id) }
  ]

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[13px]">
        <span className="font-semibold">{t('graph.title')}</span>
        <span className="truncate font-mono text-[13px] text-muted-foreground">{place}</span>
        <Select value={all ? 'all' : 'this'} onValueChange={(v) => setAll(v === 'all')}>
          <SelectTrigger size="sm" aria-label={t('graph.show')} className="ml-auto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('graph.allBranches')}</SelectItem>
            <SelectItem value="this">{t('graph.thisBranch')}</SelectItem>
          </SelectContent>
        </Select>
        <Tip label={t('graph.refresh')}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('graph.refresh')}
            onClick={() => void load()}
          >
            <RefreshCwIcon aria-hidden />
          </Button>
        </Tip>
      </header>
      {error && (
        <p role="alert" className="px-3 py-2 text-[13px] text-danger">
          {errorText(error, t)}
        </p>
      )}
      {!graph && !error && (
        <DelayedLoadingStatus label={t('changes.loading')} className="px-3 py-2" />
      )}
      {graph?.commits.length === 0 && (
        <p className="px-3 py-2 text-[13px] text-faint">{t('graph.empty')}</p>
      )}
      <div className="flex min-h-0 flex-1 flex-col @xl:flex-row">
        <div className="chart-block min-h-0 min-w-0 flex-1 overflow-auto">
          {rows.map((row) => (
            <ContextMenu key={row.commit.id}>
              <ContextMenuTrigger asChild>
                <CommitRow
                  row={row}
                  head={row.commit.id === graph?.head}
                  picked={row.commit.id === picked}
                  onPick={setPicked}
                />
              </ContextMenuTrigger>
              <ContextMenuContent>
                {choices(row.commit).map((c, i) =>
                  c ? (
                    <ContextMenuItem key={i} disabled={c.busy} onSelect={c.onPick}>
                      {c.label}
                    </ContextMenuItem>
                  ) : (
                    <ContextMenuSeparator key={i} />
                  )
                )}
              </ContextMenuContent>
            </ContextMenu>
          ))}
          {graph?.more && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="m-2"
              onClick={() => setCount(count + PAGE)}
            >
              {t('graph.more')}
            </Button>
          )}
        </div>
        {commit && (
          <Details key={commit.id} target={target} commit={commit} choices={choices(commit)} />
        )}
      </div>
      <BranchDialog
        commit={naming}
        onClose={() => setNaming(null)}
        onName={(c, name) => run(c, { kind: 'branch', name })}
      />
    </div>
  )
}

/** Props: the row, whether it is checked out or picked, and picking it. The menu adds its own. */
type RowProps = {
  row: Row
  head: boolean
  picked: boolean
  onPick: (id: string) => void
} & Omit<React.ComponentProps<'button'>, 'onClick'>

/** One commit: its piece of the graph, message, names, author and age. */
const CommitRow = memo(function CommitRow({ row, head, picked, onPick, ...rest }: RowProps) {
  const { commit } = row
  return (
    <button
      {...rest}
      type="button"
      aria-pressed={picked}
      style={{ height: ROW }}
      onClick={() => onPick(commit.id)}
      className={cn(
        'flex w-full items-center gap-2 pr-3 text-left text-[13px] hover:bg-accent',
        picked && 'bg-accent'
      )}
    >
      <GraphLines row={row} head={head} />
      <span className="min-w-24 truncate">{commit.subject}</span>
      <span className="flex min-w-0 shrink gap-2 overflow-hidden text-[13px]">
        {commit.refs.map((r) => (
          <span
            key={`${r.kind} ${r.name}`}
            className={cn('truncate', r.kind === 'tag' && 'text-muted-foreground')}
            // Its line's colour, deeper: the palette's orange is too pale to read on white.
            style={
              r.kind === 'tag'
                ? undefined
                : { color: `color-mix(in oklab, ${laneColor(row.color)} 65%, var(--foreground))` }
            }
          >
            {r.name}
          </span>
        ))}
      </span>
      <span className="ml-auto hidden w-32 shrink-0 truncate text-faint @lg:block">
        {commit.author}
      </span>
      <span className="w-16 shrink-0 text-right text-[12px] text-faint">{timeAgo(commit.at)}</span>
    </button>
  )
})

/** The picked commit: its message, files, and what can be done from it. */
function Details(p: { target: GitTarget; commit: GraphCommit; choices: Choice[] }) {
  const { t } = useTranslation()
  const { target } = p
  const { id, subject } = p.commit
  const [details, setDetails] = useState<CommitDetails | null>(null)
  useEffect(() => {
    let on = true
    api.graphDetails(target, id).then(
      (d) => on && setDetails(d),
      () => {
        // The graph's own row still says what it is.
      }
    )
    return () => {
      on = false
    }
  }, [target, id])
  const body = details?.message.split('\n').slice(1).join('\n').trim()
  return (
    <section
      aria-label={subject}
      className="flex max-h-[45%] shrink-0 flex-col gap-2 overflow-y-auto border-t border-border p-3 text-[13px] @xl:max-h-none @xl:w-[300px] @xl:border-t-0 @xl:border-l"
    >
      <h3 className="font-semibold break-words">{subject}</h3>
      <p className="font-mono text-[13px] text-muted-foreground">
        {details ? t('graph.idFiles', { id: short(id), n: details.files.length }) : short(id)}
      </p>
      {body && <p className="break-words whitespace-pre-wrap text-muted-foreground">{body}</p>}
      <ul className="font-mono text-[13px]">
        {details?.files.map((f) => (
          <li key={f.path} className="flex gap-2">
            <span
              className={
                f.code === 'A' ? 'text-green' : f.code === 'D' ? 'text-red' : 'text-warning'
              }
            >
              {f.code}
            </span>
            <span className="min-w-0 break-all">{f.path}</span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col rounded-lg border border-border p-1">
        {p.choices.map((c, i) =>
          c ? (
            <button
              key={i}
              type="button"
              disabled={c.busy}
              onClick={c.onPick}
              className="truncate rounded px-2 py-1 text-left hover:bg-accent disabled:opacity-50"
            >
              {c.label}
            </button>
          ) : (
            <hr key={i} className="my-1 border-border" />
          )
        )}
      </div>
    </section>
  )
}
