/**
 * One issue beside the list (Phase 4 §6.7.2, after Orca's issue drawers): its state, priority
 * and assignee, its text and comments, a new comment, and starting work on it.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '../../components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '../../components/ui/sheet'
import { Textarea } from '../../components/ui/textarea'
import {
  issuesEdit,
  issuesPage,
  openLink,
  type ApiError,
  type Issue,
  type IssueEdit,
  type IssuePage,
  type IssueSource
} from '../../lib/api'
import { timeAgo } from '../../lib/format'
import { toastError } from '../../lib/toast'
import { Markdown } from '../chat/Markdown'
import { Failure, Pick, Work } from './parts'
import { Loading } from './TasksPage'
import { useReply } from './useReply'
import { startWork } from './work'

/** Stands for nobody, and for people who are not on offer: a select has no empty value. */
const NOBODY = 'nobody'
const OTHERS = 'others'

/** GitHub's and GitLab's states in the app's language; the other services' as they call them. */
function stateName(t: TFunction, source: IssueSource, state: string): string {
  const known = (['open', 'closed', 'merged', 'draft'] as const).find((s) => s === state)
  return known && (source === 'github' || source === 'gitlab') ? t(`issues.states.${known}`) : state
}

/** The panel. `issue` is the row it came from, shown until the whole issue is there. */
export function IssueDrawer({
  source,
  projectId,
  issue: row,
  onChanged,
  onClose
}: {
  source: IssueSource
  projectId: string
  issue: Issue
  onChanged: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { data, error, reload } = useReply(row.id, () => issuesPage(source, projectId, row.id))
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const issue = data?.issue ?? row

  /** Makes a change, then reads the issue again; returns whether it worked. */
  const edit = async (change: IssueEdit) => {
    setBusy(true)
    try {
      await issuesEdit(source, projectId, row.id, change)
      reload()
      onChanged()
      return true
    } catch (e) {
      toastError(e as ApiError)
      return false
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      {/* Below the header band, which holds the window controls on Windows and Linux. */}
      <SheetContent aria-describedby={undefined} className="top-13 h-auto rounded-tl-lg border-t">
        <div className="flex items-baseline gap-2 border-b border-border py-3.5 pr-12 pl-5">
          <span className="flex-none text-[13px] text-faint">{issue.label}</span>
          <SheetTitle className="min-w-0 text-[15px]">{issue.title}</SheetTitle>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
          {error ? (
            <Failure {...{ error, source, projectId }} onRetry={reload} />
          ) : !data ? (
            <Loading />
          ) : (
            <>
              <Fields {...{ source, busy }} page={data} onEdit={(c) => void edit(c)} />
              <div className="text-[13.5px] select-text">
                {data.body.trim() ? (
                  <Markdown text={data.body} />
                ) : (
                  <p className="text-faint">{t('issues.noBody')}</p>
                )}
              </div>
              <section aria-label={t('issues.comments')} className="flex flex-col gap-2">
                <h3 className="text-[12.5px] text-muted-foreground">{t('issues.comments')}</h3>
                {data.comments.map((c, i) => (
                  <article key={i} className="rounded-lg border border-border px-3 py-2">
                    <div className="mb-1 flex gap-2 text-[12.5px]">
                      <span className="font-medium">{c.author}</span>
                      <span className="text-faint">{timeAgo(c.at)}</span>
                    </div>
                    <div className="text-[13.5px] select-text">
                      <Markdown text={c.body} />
                    </div>
                  </article>
                ))}
                <Textarea
                  rows={2}
                  aria-label={t('issues.writeComment')}
                  placeholder={t('issues.writeComment')}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="self-end"
                  disabled={busy || !comment.trim()}
                  onClick={async () => {
                    if (await edit({ type: 'comment', body: comment.trim() })) {
                      setComment('')
                    }
                  }}
                >
                  {t('issues.comment')}
                </Button>
              </section>
            </>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border px-5 py-3">
          <Button size="sm" variant="ghost" onClick={() => void openLink(issue.url)}>
            {t('issues.openIn', { source: t(`issues.sources.${source}`) })}
          </Button>
          <Work url={issue.url}>
            <Button size="sm" onClick={() => void startWork(projectId, issue)}>
              {t('issues.startWork')}
            </Button>
          </Work>
        </div>
      </SheetContent>
    </Sheet>
  )
}

/** State, priority and assignee; what the service does not offer is not there. */
function Fields({
  source,
  page,
  busy,
  onEdit
}: {
  source: IssueSource
  page: IssuePage
  busy: boolean
  onEdit: (change: IssueEdit) => void
}) {
  const { t } = useTranslation()
  const { issue, states, priorities, people } = page
  // By name: Jira's current state has no id, and two of its moves may lead to the same state.
  const names = [...new Set([issue.state, ...states.map((s) => s.name)])]
  const holder = people.find((p) => p.name === issue.assignee)?.id
  const others = issue.assignee && !holder ? [{ value: OTHERS, label: issue.assignee }] : []
  return (
    <div className="flex flex-wrap gap-2">
      <Pick
        label={t('issues.state')}
        disabled={busy}
        value={issue.state}
        options={names.map((n) => ({ value: n, label: stateName(t, source, n) }))}
        onChange={(name) =>
          onEdit({ type: 'state', id: states.find((s) => s.name === name)?.id ?? '' })
        }
      />
      {priorities.length > 0 && (
        <Pick
          label={t('issues.priority')}
          disabled={busy}
          value={priorities.find((p) => p.name === issue.priority)?.id ?? ''}
          options={priorities.map((p) => ({ value: p.id, label: p.name }))}
          onChange={(id) => onEdit({ type: 'priority', id })}
        />
      )}
      <Pick
        label={t('issues.assignee')}
        disabled={busy}
        value={issue.assignee ? (holder ?? OTHERS) : NOBODY}
        options={[
          { value: NOBODY, label: t('issues.nobody') },
          ...others,
          ...people.map((p) => ({ value: p.id, label: p.name }))
        ]}
        onChange={(id) =>
          id !== OTHERS && onEdit({ type: 'assignee', id: id === NOBODY ? null : id })
        }
      />
    </div>
  )
}
