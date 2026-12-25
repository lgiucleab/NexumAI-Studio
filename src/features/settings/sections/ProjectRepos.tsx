/** The "Repositories" part of a project's Settings page (Phase 4 §6.1.8): a folder that holds several. */
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HookSettings, ProjectRepo, RepoSettings } from '../../../lib/api'
import { useApp } from '../../../stores/app'
import { BranchList } from '../../worktree/BranchFrom'
import { baseLabel, withRepo } from '../../worktree/repos'
import { ROWS, SettingRow } from '../rows'

/** Where a branch is pushed unless another remote was chosen. */
const ORIGIN = 'origin'

/** Each repository: whether new chats start with it, its remote and its base branch. */
export function ProjectRepos(p: {
  projectId: string
  chosen: RepoSettings[]
  onSave: (s: Partial<HookSettings>) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const repos = useApp((s) => s.repos[p.projectId])
  if (!repos?.length) {
    return null
  }
  const save = (name: string, change: Partial<RepoSettings>) =>
    void p
      .onSave({ repos: withRepo(p.chosen, name, change) })
      // The usual base of each is worked out from these settings.
      .then(() => useApp.getState().refreshGit({ projectId: p.projectId }))
  return (
    <section role="group" aria-label={t('taskRepos.title')} className="mt-2">
      <h3 className="text-sm font-medium">{t('taskRepos.title')}</h3>
      <p className="text-settings-detail text-muted-foreground">{t('taskRepos.hint')}</p>
      <div className={ROWS}>
        {repos.map((r) => {
          const own = p.chosen.find((c) => c.name === r.name)
          const remote = own?.remote ?? ORIGIN
          return (
            <SettingRow key={r.name} title={r.name}>
              {r.remotes.length > 1 && (
                <Select value={remote} onValueChange={(v) => save(r.name, { remote: v })}>
                  <SelectTrigger size="sm" aria-label={`${r.name}: ${t('taskRepos.remote')}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {r.remotes.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Base
                projectId={p.projectId}
                repo={r}
                picked={own?.baseRef ?? null}
                onPick={(baseRef) => save(r.name, { baseRef })}
              />
              <Checkbox
                aria-label={`${r.name}: ${t('taskRepos.inNewChats')}`}
                checked={!own?.unticked}
                onCheckedChange={(on) => save(r.name, { unticked: on !== true })}
              />
            </SettingRow>
          )
        })}
      </div>
    </section>
  )
}

/** The base branch of one repository. */
function Base(p: {
  projectId: string
  repo: ProjectRepo
  picked: string | null
  onPick: (base: string | null) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const usual = p.repo.branch ?? 'HEAD'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="secondary"
          aria-label={`${p.repo.name}: ${t('taskRepos.base')}`}
          className="max-w-52"
        >
          <span className="truncate">{p.repo.base ? baseLabel(p.repo.base) : usual}</span>
          <ChevronDownIcon aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] p-0">
        <BranchList
          projectId={p.projectId}
          repo={p.repo.name}
          picked={p.picked}
          usual={usual}
          defaultRef={null}
          onPick={(base) => {
            p.onPick(base)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}
