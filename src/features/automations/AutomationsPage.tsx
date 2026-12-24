/**
 * The Automations rail page (Phase 4 §6.7.1, after Orca's Automations): every automation with
 * when it runs, how its last run went, and its switch; a row opens its runs.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import { Switch } from '../../components/ui/switch'
import * as api from '../../lib/api'
import { useApp } from '../../stores/app'
import { useAutomations } from '../../stores/automations'
import { DOT } from '../chat/format'
import {
  FilterPills,
  RailPage,
  RailPageHeader,
  RailPageSearch,
  RailPageToolbar
} from '../rail/RailPage'
import { AutomationDetail } from './AutomationDetail'
import { AutomationDialog } from './AutomationDialog'
import { RunState } from './RunState'
import { dayAndTime, ruleOf, sayWhen } from './when'

const FILTERS = ['all', 'on', 'paused'] as const

/** The page: the list, or the automation that was opened. */
export function AutomationsPage() {
  const { t } = useTranslation()
  const list = useAutomations((s) => s.list)
  const load = useAutomations((s) => s.load)
  const hasProjects = useApp((s) => s.projects.length > 0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all')
  const [creating, setCreating] = useState(false)
  const [opened, setOpened] = useState<string | null>(null)
  useEffect(() => void load(), [load])
  const detail = list?.find((a) => a.id === opened)
  if (detail) {
    return <AutomationDetail automation={detail} onBack={() => setOpened(null)} />
  }
  const q = query.trim().toLowerCase()
  const rows = (list ?? []).filter(
    ({ setup }) =>
      setup.name.toLowerCase().includes(q) &&
      (filter === 'all' || setup.enabled === (filter === 'on'))
  )
  const head = 'px-3 py-2 text-left text-[12px] font-medium text-muted-foreground'
  const empty = list?.length === 0
  // On an empty page the one button is in the middle, else in the header.
  const add = (
    <Button size="sm" disabled={!hasProjects} onClick={() => setCreating(true)}>
      {t('automations.new')}
    </Button>
  )
  return (
    <RailPage
      label={t('rail.pages.automations')}
      header={
        <RailPageHeader
          title={t('rail.pages.automations')}
          count={list?.length}
          actions={!empty && add}
        />
      }
      toolbar={
        !empty && (
          <RailPageToolbar>
            <RailPageSearch label={t('automations.search')} value={query} onChange={setQuery} />
            <FilterPills
              label={t('rail.filters.label')}
              value={filter}
              options={FILTERS.map((f) => ({ value: f, label: t(`automations.filters.${f}`) }))}
              onChange={setFilter}
            />
          </RailPageToolbar>
        )
      }
    >
      {empty && (
        <EmptyState
          icon={CalendarClock}
          title={t('automations.empty')}
          description={t('automations.about')}
        >
          {add}
        </EmptyState>
      )}
      {rows.length > 0 && (
        <table className="w-full text-[13px]">
          <thead className="border-b border-border">
            <tr>
              <th className={`${head} pl-6`}>{t('automations.name')}</th>
              <th className={head}>{t('automations.when.label')}</th>
              <th className={head}>{t('automations.nextRun')}</th>
              <th className={head}>{t('automations.lastRun')}</th>
              <th className={`${head} pr-6`}>{t('automations.on')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <Row key={a.id} automation={a} onOpen={() => setOpened(a.id)} />
            ))}
          </tbody>
        </table>
      )}
      {creating && <AutomationDialog automation={null} onClose={() => setCreating(false)} />}
    </RailPage>
  )
}

/** One automation's row. */
function Row({ automation, onOpen }: { automation: api.Automation; onOpen: () => void }) {
  const { t, i18n } = useTranslation()
  const run = useAutomations((s) => s.run)
  const { id, setup, nextRunAt, lastRun } = automation
  const project = useApp((s) => s.projects.find((p) => p.id === setup.projectId)?.name)
  const client = useApp((s) => s.accounts.find((a) => a.id === setup.accountId)?.client)
  const place = [project, client && t(`clients.${client}`)].filter(Boolean).join(DOT)
  return (
    <tr aria-label={setup.name} className="border-b border-border hover:bg-accent/40">
      <td className="py-2 pr-3 pl-6">
        <button type="button" className="h-6 font-medium hover:underline" onClick={onOpen}>
          {setup.name}
        </button>
        <div className="text-[12px] text-faint">{place}</div>
      </td>
      <td className="px-3" title={ruleOf(setup.schedule)}>
        {sayWhen(setup.schedule, t, i18n.language)}
      </td>
      <td className="px-3">
        {setup.enabled ? dayAndTime(nextRunAt, i18n.language) : t('automations.paused')}
      </td>
      <td className="max-w-60 px-3">{lastRun && <RunState run={lastRun} />}</td>
      <td className="pr-6 pl-3">
        <Switch
          aria-label={t('automations.onName', { name: setup.name })}
          checked={setup.enabled}
          onCheckedChange={(on) => void run(() => api.automationsSetEnabled(id, on))}
        />
      </td>
    </tr>
  )
}
