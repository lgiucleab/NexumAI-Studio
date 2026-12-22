/**
 * A pull request as a tab (Phase 4 §6.4.7): its conversation, checks and files, opened by its
 * number at the top of Changes. All of it goes through the user's own `gh`, and nothing is
 * posted or merged without a click.
 */
import { GitPullRequestIcon } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '../../components/ui/button'
import { DelayedLoadingStatus } from '../../components/ui/DelayedLoadingStatus'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../components/ui/tabs'
import * as api from '../../lib/api'
import type { ApiError, GitTarget, PrAction, PrInfo, PrPage } from '../../lib/api'
import { errorText, toastError } from '../../lib/toast'
import { targetKey, useApp } from '../../stores/app'
import { Checks } from '../scm/Checks'
import { StackMap } from '../scm/StackMap'
import { Conversation } from './Conversation'
import { MergeBar } from './MergeBar'

/** How often an open one is read again while it shows. */
const RELOAD_MS = 60_000

/** The icon's color per state. */
const STATE = {
  open: 'text-green',
  draft: 'text-faint',
  merged: 'text-attention',
  closed: 'text-red'
}

/** A state in words. */
function stateText(t: TFunction, state: PrInfo['state']): string {
  return {
    open: t('stack.status.open'),
    draft: t('stack.status.draft'),
    merged: t('stack.status.merged'),
    closed: t('stack.status.closed')
  }[state]
}

/** The tab. */
export function PrTab({ target, number }: { target: GitTarget; number: number }) {
  const { t } = useTranslation()
  const [page, setPage] = useState<PrPage | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try {
      setPage(await api.scmPrPage(target, number))
      setError(null)
    } catch (e) {
      setError(e as ApiError)
    }
  }, [target, number])
  useEffect(() => {
    const again = () => document.visibilityState === 'visible' && void load()
    void load()
    const timer = setInterval(again, RELOAD_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  /** Does something on GitHub, then reads it again; whether it went. */
  const act = useCallback(
    async (action: PrAction) => {
      setBusy(true)
      try {
        await api.scmPrAct(target, number, action)
        await load()
        return true
      } catch (e) {
        toastError(e as ApiError)
        return false
      } finally {
        setBusy(false)
      }
    },
    [target, number, load]
  )

  if (!page) {
    return error ? (
      <div className="flex flex-col items-start gap-2 p-4 text-[13px]">
        <p role="alert" className="text-danger">
          {errorText(error)}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
          {t('pr.retry')}
        </Button>
      </div>
    ) : (
      <DelayedLoadingStatus label={t('pr.loading')} className="p-4" />
    )
  }
  const { pr } = page
  const failed = pr.runs.filter((r) => r.state === 'failing').length
  const said = page.comments.length + page.threads.length
  return (
    <Tabs defaultValue="conversation" className="min-h-0 flex-1 gap-0">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3.5 py-2 text-[13px]">
        <GitPullRequestIcon
          role="img"
          aria-label={stateText(t, pr.state)}
          className={`size-4 shrink-0 ${STATE[pr.state]}`}
        />
        <h2 className="min-w-0 truncate font-semibold">{pr.title}</h2>
        <span className="truncate text-faint">
          {t('pr.place', { n: pr.number, base: pr.base, branch: page.branch })}
        </span>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="ml-auto"
          onClick={() => void api.openLink(pr.url)}
        >
          {t('pr.openOnGithub')}
        </Button>
      </header>
      <TabsList variant="line" className="px-2">
        <TabsTrigger value="conversation">
          {t('pr.conversation')}
          <span className="text-faint">{said || null}</span>
        </TabsTrigger>
        <TabsTrigger value="checks">
          {t('ci.checks')}
          <span className="text-red">{failed || null}</span>
        </TabsTrigger>
        <TabsTrigger value="files">
          {t('pr.files')}
          <span className="text-faint">{page.fileCount}</span>
        </TabsTrigger>
      </TabsList>
      {error && (
        <p role="alert" className="border-t border-border px-3.5 py-1.5 text-[12.5px] text-danger">
          {errorText(error)}
        </p>
      )}
      <MergeBar target={target} page={page} busy={busy} act={act} />
      <TabsContent value="conversation" className="min-h-0 overflow-y-auto">
        <Conversation target={target} page={page} busy={busy} act={act} />
      </TabsContent>
      <TabsContent value="checks" className="min-h-0 overflow-y-auto py-1.5">
        {pr.runs.length === 0 && (
          <p className="px-3.5 py-2 text-[13px] text-faint">{t('scm.pr.checks.none')}</p>
        )}
        <Checks target={target} pr={pr} onChange={() => void load()} />
        <StackMap target={target} pr={pr} onChange={() => void load()} />
      </TabsContent>
      <TabsContent value="files" className="min-h-0 overflow-y-auto py-1.5">
        <Files target={target} page={page} />
      </TabsContent>
    </Tabs>
  )
}

/** The files: each opens in Review against the base when its branch is here, else on GitHub. */
function Files({ target, page }: { target: GitTarget; page: PrPage }) {
  const { t } = useTranslation()
  const { pr, branch, files } = page
  const here = useApp((s) => {
    const st = s.git[targetKey(target)]
    return st && st !== 'loading' ? st.branch === branch : false
  })
  const open = async (path: string) => {
    if (!here) {
      return void api.openLink(`${pr.url}/files`)
    }
    try {
      const full = await api.reviewStart(target, pr.base)
      const app = useApp.getState()
      await app.openReview(target)
      await app.compareReview({ full, name: pr.base })
      await app.selectReviewFile(path)
    } catch (e) {
      toastError(e as ApiError)
    }
  }
  return (
    <ul className="flex flex-col text-[13px]">
      {files.map((f) => (
        <li key={f.path}>
          <button
            type="button"
            onClick={() => void open(f.path)}
            className="flex w-full items-center gap-2 px-3.5 py-1 text-left hover:bg-accent"
          >
            <span className="min-w-0 truncate font-mono">{f.path}</span>
            <span className="ml-auto shrink-0 font-mono text-[12px] text-green">
              {t('pr.added', { n: f.added })}
            </span>
            <span className="shrink-0 font-mono text-[12px] text-red">
              {t('pr.removed', { n: f.removed })}
            </span>
          </button>
        </li>
      ))}
      {page.fileCount > files.length && (
        <li className="px-3.5 py-1 text-faint">
          {t('pr.moreFiles', { n: page.fileCount - files.length })}
        </li>
      )}
    </ul>
  )
}
