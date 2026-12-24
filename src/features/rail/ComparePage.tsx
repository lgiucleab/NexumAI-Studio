/**
 * The Compare rail page (spec 4.5): the comparison open now, with Show, and a form that starts
 * a new one in any project. Comparisons live in memory only, so there is no history list.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { findSession, useApp, accountOf } from '../../stores/app'
import { Choice } from '../automations/Choice'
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
      <div className="mx-auto flex w-full max-w-[608px] flex-col gap-3 px-6 pt-10 pb-6">
        <h3 className="text-[15px] font-medium">{t('rail.compare.new')}</h3>
        <p className="-mt-2 text-[13px] text-muted-foreground">{t('compare.body')}</p>
        <Choice
          label={t('rail.compare.project')}
          value={projectId}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
          onChange={setProjectId}
        />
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
      (id) => accountOf(s, findSession(s, id)?.accountId)?.name ?? ''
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
        <span className="min-w-0 flex-1 truncate text-[14px]">{line}</span>
        <Button variant="outline" size="sm" onClick={() => useApp.getState().setScreen('work')}>
          {t('rail.compare.show')}
        </Button>
      </div>
    </>
  )
}
