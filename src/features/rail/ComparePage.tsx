/**
 * The Compare rail page (spec 4.5): the comparison open now, with Show, and a form that starts
 * a new one in any project. Comparisons live in memory only, so there is no history list.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { findSession, useApp } from '../../stores/app'
import { CompareForm } from '../compare/CompareDialog'
import { RailPage, RailPageHeader } from './RailPage'
import { useTour } from '../tours/useTour'

/** The page. */
export function ComparePage() {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const [projectId, setProjectId] = useState(
    () => useApp.getState().activeProject ?? projects[0]?.id ?? ''
  )
  useTour('compare', projects.length > 0)
  return (
    <RailPage
      label={t('rail.pages.compare')}
      header={<RailPageHeader title={t('rail.pages.compare')} />}
    >
      <OpenComparison />
      <h3 className="px-6 pt-4 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {t('rail.compare.new')}
      </h3>
      <div className="flex max-w-[560px] flex-col gap-3 px-6 py-2">
        <label className="flex flex-col gap-1 text-[13px] text-muted-foreground">
          {t('rail.compare.project')}
          <select
            aria-label={t('rail.compare.project')}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded-md border border-input bg-default px-2 py-1.5 text-[14px] text-foreground"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {projectId && (
          // Keyed by project so a new project starts a fresh form.
          <CompareForm
            key={projectId}
            projectId={projectId}
            accountId={undefined}
            onStarted={() => {}}
          />
        )}
      </div>
    </RailPage>
  )
}

/** The comparison open now, if any: its project and accounts, and Show. */
function OpenComparison() {
  const { t } = useTranslation()
  const line = useApp((s) => {
    if (!s.compare) {
      return null
    }
    const project = s.projects.find((p) => p.id === s.compare!.projectId)?.name ?? ''
    const [a, b] = s.compare.ids.map(
      (id) => s.accounts.find((x) => x.id === findSession(s, id)?.accountId)?.name ?? ''
    )
    return `${project} · ${t('rail.compare.versus', { a, b })}`
  })
  if (!line) {
    return null
  }
  return (
    <>
      <h3 className="px-6 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {t('rail.compare.openNow')}
      </h3>
      <div className="flex items-center gap-3 border-b border-border px-6 py-2.5">
        <span aria-hidden className="size-[7px] flex-none rounded-full bg-accent" />
        <span className="min-w-0 flex-1 truncate text-[13.5px]">{line}</span>
        <Button variant="outline" size="sm" onClick={() => useApp.getState().setScreen('work')}>
          {t('rail.compare.show')}
        </Button>
      </div>
    </>
  )
}
