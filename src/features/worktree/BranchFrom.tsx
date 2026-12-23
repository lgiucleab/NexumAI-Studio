/**
 * A draft's "from main" button (Phase 4 §6.1.4 and §6.1.10): what the new worktree's branch
 * starts from (a branch, a remote branch or a commit), the chat's name and the branch's name.
 * Right-clicking a branch makes it the project's default. Follows Orca's Create From picker.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  StarIcon
} from 'lucide-react'
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '../../components/ui/command'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '../../components/ui/context-menu'
import { Input } from '../../components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'
import * as api from '../../lib/api'
import type { ApiError, Branch, Session } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { draftNames, draftParts, useApp, type WorktreeChoice } from '../../stores/app'
import { useHooks } from '../../stores/hooks'
import { EmojiInput } from './EmojiInput'
import { baseLabel, repoRows, withRepo } from './repos'

/** The most branches listed at once; searching finds the rest. */
const MAX_ROWS = 50
const NO_SESSIONS: Session[] = []

/** Props: the draft's project, and the message being typed (it names the chat). */
type Props = { projectId: string; message: string }

/** The button and its popover. */
export function BranchFrom({ projectId, message }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const draft = useApp((s) => s.draft)
  const git = useApp((s) => s.git[`p:${projectId}`])
  const defaultRef = useHooks((s) => s.views[projectId]?.settings.baseRef ?? null)
  const parts = draftParts(draft, projectId)
  const choice = parts.choice ?? { projectId, name: '', branch: '', base: null }
  const set = (change: Partial<WorktreeChoice>) =>
    void useApp.getState().setOptions(null, { worktree: { ...choice, ...change } })
  const inside = useApp((s) => s.repos[projectId])
  const chosen = useHooks((s) => s.views[projectId]?.settings.repos)
  // Several repositories: each chip under the message has its own list.
  const rows = repoRows(inside, chosen, parts.choice).filter((r) => r.on)
  const host = choice.host?.id
  // The branch a host's folder is on is only known there.
  const current = !host && git && git !== 'loading' ? git.branch : null
  const usual = defaultRef
    ? baseLabel(defaultRef)
    : host
      ? t('branchFrom.default')
      : (current ?? 'HEAD')
  const from = rows.length
    ? [...new Set(rows.map((r) => r.from))].join(', ')
    : choice.base
      ? baseLabel(choice.base)
      : usual
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex max-w-52 items-center gap-1 rounded-md bg-default px-2 py-0.5 text-[12.5px] whitespace-nowrap text-muted-foreground hover:text-foreground"
        >
          <span className="truncate">{t('branchFrom.from', { branch: from })}</span>
          <ChevronDownIcon aria-hidden size={12} className="flex-none" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[360px] p-0">
        <div className="flex flex-col gap-2.5 p-3">
          <Field label={t('branchFrom.name')}>
            <EmojiInput
              label={t('branchFrom.name')}
              value={choice.name}
              placeholder={draftNames(null, parts.link, message).title}
              onChange={(name) => set({ name })}
            />
          </Field>
          <Field label={t('branchFrom.branchName')}>
            <Input
              aria-label={t('branchFrom.branchName')}
              value={choice.branch}
              placeholder={draftNames({ ...choice, branch: '' }, parts.link, message).branch}
              onChange={(e) => set({ branch: e.target.value })}
              spellCheck={false}
              className="h-8 font-mono text-[12.5px]"
            />
          </Field>
        </div>
        {rows.length === 0 && (
          <>
            <div className="px-3 pb-1 text-[12px] text-muted-foreground">
              {t('branchFrom.title')}
            </div>
            <BranchList
              projectId={projectId}
              host={host}
              picked={choice.base}
              usual={usual}
              defaultRef={defaultRef ?? (current && `refs/heads/${current}`)}
              onPick={(base) => {
                set({ base })
                setOpen(false)
              }}
            />
          </>
        )}
      </PopoverContent>
    </Popover>
  )
}

/** A labelled field. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div aria-hidden className="mb-1 text-[12px] text-muted-foreground">
        {label}
      </div>
      {children}
    </div>
  )
}

/** The searchable branches: the default first, then local and remote ones. */
export function BranchList(p: {
  projectId: string
  /** One repository of a project that holds several. */
  repo?: string
  /** The SSH host whose folder of the project is asked. */
  host?: string
  /** The base chosen; null = the default. */
  picked: string | null
  /** The default's label. */
  usual: string
  /** The default's full ref, when it is a branch. */
  defaultRef: string | null
  onPick: (base: string | null) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [branches, setBranches] = useState<Branch[]>([])
  const sessions = useApp((s) => s.sessions[p.projectId] ?? NO_SESSIONS)
  useEffect(() => {
    let gone = false
    api
      .gitBranches(p.projectId, p.repo, p.host)
      .then((list) => gone || setBranches(list))
      .catch((e: ApiError) => toastError(e))
    return () => void (gone = true)
  }, [p.projectId, p.repo, p.host])

  const typed = query.trim()
  const commit = /^[0-9a-f]{7,40}$/i.test(typed) ? typed : null
  const found = useMemo(() => {
    const q = typed.toLowerCase()
    return branches.filter((b) => b.full !== p.defaultRef && b.name.toLowerCase().includes(q))
  }, [branches, typed, p.defaultRef])
  const showDefault = p.usual.toLowerCase().includes(typed.toLowerCase())
  const groups = [
    { label: t('branchFrom.local'), Icon: GitBranchIcon, list: found.filter((b) => !b.remote) },
    { label: t('branchFrom.remote'), Icon: CloudIcon, list: found.filter((b) => b.remote) }
  ]

  const makeDefault = (full: string) => {
    const settings = useHooks.getState().views[p.projectId]?.settings
    if (settings) {
      const change = p.repo
        ? { repos: withRepo(settings.repos, p.repo, { baseRef: full }) }
        : { baseRef: full }
      void useHooks
        .getState()
        .save(p.projectId, { ...settings, ...change })
        .then(() => useApp.getState().refreshGit({ projectId: p.projectId }))
    }
  }

  return (
    <Command shouldFilter={false}>
      <CommandInput placeholder={t('branchFrom.search')} value={query} onValueChange={setQuery} />
      <CommandList className="max-h-60">
        {showDefault && (
          <CommandItem value="default" onSelect={() => p.onPick(null)}>
            {p.picked === null ? <CheckIcon aria-hidden /> : <GitBranchIcon aria-hidden />}
            <span className="truncate">{p.usual}</span>
            <span className="ml-auto text-[12px] text-faint">{t('branchFrom.default')}</span>
          </CommandItem>
        )}
        {commit && (
          <CommandItem value={`commit:${commit}`} onSelect={() => p.onPick(commit)}>
            <GitCommitHorizontalIcon aria-hidden />
            <span className="truncate">{t('branchFrom.commit', { id: commit })}</span>
          </CommandItem>
        )}
        {groups.map(
          ({ label, Icon, list }) =>
            list.length > 0 && (
              <CommandGroup key={label} heading={label}>
                {list.slice(0, MAX_ROWS).map((b) => (
                  <ContextMenu key={b.full}>
                    <ContextMenuTrigger asChild>
                      <CommandItem value={b.full} onSelect={() => p.onPick(b.full)}>
                        {p.picked === b.full ? <CheckIcon aria-hidden /> : <Icon aria-hidden />}
                        <span className="truncate" title={b.name}>
                          {b.name}
                        </span>
                        <span className="ml-auto max-w-[45%] truncate text-[12px] text-faint">
                          {!b.remote && sessions.find((s) => s.branch === b.name)?.title}
                        </span>
                      </CommandItem>
                    </ContextMenuTrigger>
                    <ContextMenuContent>
                      <ContextMenuItem onSelect={() => makeDefault(b.full)}>
                        <StarIcon aria-hidden />
                        {t('branchFrom.setDefault')}
                      </ContextMenuItem>
                    </ContextMenuContent>
                  </ContextMenu>
                ))}
              </CommandGroup>
            )
        )}
        {!showDefault && !commit && found.length === 0 && (
          <p className="px-3 py-2 text-[13px] text-faint">{t('branchFrom.none')}</p>
        )}
      </CommandList>
    </Command>
  )
}
