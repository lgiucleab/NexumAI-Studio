/**
 * "PRs: 1/2" in a task folder's Source Control (Phase 4 §6.1.8): opens each repository's pull
 * request, or creates the missing ones, titled after the chat.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import * as api from '../../lib/api'
import type { PrInfo } from '../../lib/api'
import { cn } from '../../lib/cn'
import { findSession, useApp } from '../../stores/app'
import { toastPrOpened } from './prToast'

/** The badge and its menu; nothing until read, or for a chat without a task folder. */
export function RepoPrs({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const session = useApp((s) => findSession(s, sessionId))
  const [prs, setPrs] = useState<{ repo: string; pr: PrInfo | null }[]>([])
  const [busy, setBusy] = useState(false)
  // One string, so the list being read again with the chats doesn't ask gh again.
  const names = session?.worktreePath ? session.repos.join('\n') : ''
  const load = useCallback(async () => {
    const list = names ? names.split('\n') : []
    setPrs(
      await Promise.all(
        list.map(async (repo) => ({
          repo,
          pr: await api.scmPrInfo({ sessionId, repo }).catch(() => null)
        }))
      )
    )
  }, [sessionId, names])
  useEffect(() => void load(), [load])
  if (!session || prs.length === 0) {
    return null
  }
  const found = prs.filter((p) => p.pr)
  const missing = prs.filter((p) => !p.pr).map((p) => p.repo)
  const passing = found.length === prs.length && prs.every((p) => p.pr?.checks === 'passing')

  /** Pushes and opens a pull request for each repository without one; failures show in the panel. */
  async function create(title: string) {
    setBusy(true)
    for (const repo of missing) {
      const target = { sessionId, repo }
      await useApp.getState().gitRun(target, async () => {
        const base = await api.scmPrBase(target)
        toastPrOpened(await api.scmPrCreate(target, { title, body: '', base, draft: false }))
      })
    }
    await load()
    setBusy(false)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={busy}
        className={cn(
          'ml-auto flex items-center gap-1 rounded-full border border-input px-2 py-0.5 text-[12.5px] text-muted-foreground hover:text-foreground disabled:opacity-40',
          passing && 'border-green/40 text-green'
        )}
      >
        {t('taskRepos.prs', { open: found.length, total: prs.length })}
        {passing && <CheckIcon aria-hidden className="size-3" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {found.map(({ repo, pr }) => (
          <DropdownMenuItem key={repo} onSelect={() => pr && void api.openLink(pr.url)}>
            {[repo, t('scm.pr.link', { n: pr?.number })].join(' · ')}
          </DropdownMenuItem>
        ))}
        {missing.length > 0 && (
          <DropdownMenuItem onSelect={() => void create(session.title)}>
            {t('taskRepos.createPrs', { repos: missing.join(', ') })}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
