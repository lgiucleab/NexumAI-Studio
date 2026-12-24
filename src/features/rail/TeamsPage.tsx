/**
 * The Teams rail page (spec 4.5): every project's agent teams in Orca's page frame, with a
 * search, each team's roles, review round and state, Open, and New team. The sidebar's Teams
 * section stays as it is.
 */
import { StatusGlyph } from '../../components/StatusGlyph'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import type { Team } from '../../lib/api'
import { noRepo, useApp } from '../../stores/app'
import { buildTranscript, sessionLine } from '../chat/transcript'
import { NewTeamDialog } from '../teams/NewTeamDialog'
import { RailPage, RailPageHeader, RailPageSearch, RailPageToolbar } from './RailPage'
import { UsersRound } from 'lucide-react'
import { EmptyState } from '../../components/ui/empty-state'

/** The page. */
export function TeamsPage() {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const teams = useApp((s) => s.teams)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  // New team goes to the project on screen, else the first one.
  const target = useApp((s) => s.activeProject ?? s.projects[0]?.id ?? null)
  const targetNoRepo = useApp((s) => !!target && noRepo(s, target))
  const accounts = useApp((s) => s.accounts)
  const createTeam = useApp((s) => s.createTeam)
  const q = query.trim().toLowerCase()
  const groups = projects
    .map((p) => ({
      project: p,
      teams: (teams[p.id] ?? []).filter((team) => team.name.toLowerCase().includes(q))
    }))
    .filter((g) => g.teams.length > 0)
  const total = projects.reduce((n, p) => n + (teams[p.id]?.length ?? 0), 0)
  const empty = total === 0
  // On an empty page the one button is in the middle, else in the header.
  const add = (
    <Button size="sm" disabled={!target} onClick={() => setCreating(true)}>
      {t('teams.add')}
    </Button>
  )
  return (
    <RailPage
      label={t('rail.pages.teams')}
      header={
        <RailPageHeader title={t('rail.pages.teams')} count={total} actions={!empty && add} />
      }
      toolbar={
        !empty && (
          <RailPageToolbar>
            <RailPageSearch label={t('rail.teams.search')} value={query} onChange={setQuery} />
          </RailPageToolbar>
        )
      }
    >
      {empty && (
        <EmptyState
          icon={UsersRound}
          title={t('rail.teams.emptyTitle')}
          description={t('rail.teams.empty')}
        >
          {add}
        </EmptyState>
      )}
      {groups.map((g) => (
        <section key={g.project.id} aria-label={g.project.name}>
          <h3 className="px-6 pt-3 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {g.project.name}
          </h3>
          <ul>
            {g.teams.map((team) => (
              <TeamRow key={team.id} team={team} />
            ))}
          </ul>
        </section>
      ))}
      {creating && target && (
        <NewTeamDialog
          projectId={target}
          noRepo={targetNoRepo}
          accounts={accounts}
          onCreate={createTeam}
          onClose={() => setCreating(false)}
        />
      )}
    </RailPage>
  )
}

/** One team: a state dot, its name, roles and round, and Open. */
function TeamRow({ team }: { team: Team }) {
  const { t } = useTranslation()
  const openTeam = useApp((s) => s.openTeam)
  const ids = team.agents.map((a) => a.sessionId)
  // Only this team's sessions and events, so other chats streaming don't re-render it.
  const statuses = useApp(
    useShallow((s) => ids.map((id) => s.sessions[team.projectId]?.find((x) => x.id === id)?.status))
  )
  const events = useApp(useShallow((s) => ids.map((id) => s.events[id])))
  const needs = useMemo(
    () => events.some((ev) => !!ev && sessionLine(buildTranscript(ev))?.kind === 'needs'),
    [events]
  )
  const running = statuses.includes('running')
  const roles = team.agents.map((a) => t(`teams.roles.${a.role}`)).join(' · ')
  const details = [
    t('rail.teams.round', { n: team.reviews, max: team.maxRounds }),
    team.auto ? t('rail.teams.auto') : null
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li
      aria-label={team.name}
      className="flex items-center gap-3 border-b border-border px-6 py-2.5"
    >
      <StatusGlyph status={needs ? 'permission' : running ? 'working' : 'idle'} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px]">{team.name}</div>
        <div className="truncate text-[12px] text-muted-foreground">
          {[roles, details].join(' — ')}
        </div>
      </div>
      <Button variant="outline" size="sm" onClick={() => openTeam(team)}>
        {t('rail.teams.open')}
      </Button>
    </li>
  )
}
