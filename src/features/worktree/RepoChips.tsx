/**
 * Under a draft's message, in a folder of several repositories (Phase 4 §6.1.8): the ones the
 * chat needs, each with what its worktree starts from.
 */
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import { draftParts, useApp, type RepoChoice } from '../../stores/app'
import { useHooks } from '../../stores/hooks'
import { BranchList } from './BranchFrom'
import { repoRows, type RepoRow } from './repos'

/** The chips; nothing for a project that is one repository. */
export function RepoChips({ projectId }: { projectId: string }) {
  const { t } = useTranslation()
  const repos = useApp((s) => s.repos[projectId])
  const settings = useHooks((s) => s.views[projectId]?.settings.repos)
  const { choice } = draftParts(
    useApp((s) => s.draft),
    projectId
  )
  const rows = repoRows(repos, settings, choice)
  const only = rows.filter((r) => r.on).length === 1
  /** Changes one repository's tick or base, keeping what is shown for the others. */
  const set = (name: string, change: Partial<RepoChoice>) => {
    const now = Object.fromEntries(rows.map(({ name: n, on, base }) => [n, { on, base }]))
    void useApp.getState().setOptions(null, {
      worktree: {
        projectId,
        name: '',
        branch: '',
        base: null,
        ...choice,
        repos: { ...now, [name]: { ...now[name], ...change } }
      }
    })
  }
  if (rows.length === 0) {
    return null
  }
  return (
    <div role="group" aria-label={t('taskRepos.title')} className="flex flex-wrap gap-1.5 py-1.5">
      {rows.map((r) => (
        <span
          key={r.name}
          className="flex max-w-full items-center gap-1.5 rounded-md border border-input px-2 py-0.5 text-[12.5px]"
        >
          <label className="flex min-w-0 items-center gap-1.5">
            <Checkbox
              size="sm"
              checked={r.on}
              // A chat needs at least one.
              disabled={!r.usable || (r.on && only)}
              onCheckedChange={(on) => set(r.name, { on: on === true })}
            />
            <span className="truncate">{r.name}</span>
          </label>
          {!r.usable && <span className="text-faint">{t('taskRepos.noCommits')}</span>}
          {r.on && <From projectId={projectId} row={r} onPick={(base) => set(r.name, { base })} />}
        </span>
      ))}
    </div>
  )
}

/** "from main ⌄": what one repository's worktree starts from. */
function From(p: { projectId: string; row: RepoRow; onPick: (base: string | null) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const label = t('branchFrom.from', { branch: p.row.from })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${p.row.name}: ${label}`}
          className="flex max-w-40 items-center gap-0.5 whitespace-nowrap text-muted-foreground hover:text-foreground"
        >
          <span className="truncate">{label}</span>
          <ChevronDownIcon aria-hidden size={12} className="flex-none" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[320px] p-0">
        <BranchList
          projectId={p.projectId}
          repo={p.row.name}
          picked={p.row.base}
          usual={p.row.usual}
          defaultRef={p.row.usualRef}
          onPick={(base) => {
            p.onPick(base)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
