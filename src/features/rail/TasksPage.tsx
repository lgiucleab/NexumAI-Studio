/**
 * The Tasks rail page (spec 4.5): the background tasks the right panel's Tasks tool lists, on a
 * whole page with All / Needs you / Running filters. Orca's issue tasks join it in Phase 4.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TasksTab, type TaskFilter } from '../tasks/TasksTab'
import { FilterPills, RailPage, RailPageHeader, RailPageToolbar } from './RailPage'

/** The page. */
export function TasksPage() {
  const { t } = useTranslation()
  const [filter, setFilter] = useState<TaskFilter>('all')
  return (
    <RailPage
      label={t('rail.pages.tasks')}
      className="flex flex-col"
      header={<RailPageHeader title={t('rail.pages.tasks')} />}
      toolbar={
        <RailPageToolbar>
          <FilterPills
            label={t('rail.filters.label')}
            value={filter}
            onChange={setFilter}
            options={(['all', 'needs', 'running'] as TaskFilter[]).map((v) => ({
              value: v,
              label: t(`rail.filters.${v}`)
            }))}
          />
        </RailPageToolbar>
      }
    >
      <TasksTab filter={filter} page />
    </RailPage>
  )
}
