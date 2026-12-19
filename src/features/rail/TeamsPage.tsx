/**
 * The Teams rail page (spec 4.5): every project's agent teams in Orca's page frame, with a
 * search, each team's roles, review round and state, Open, and New team. The sidebar's Teams
 * section stays as it is.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '@/components/ui/button'
import type { Team } from '../../lib/api'
import { cn } from '../../lib/cn'
import { chatAccounts, noRepo, useApp } from '../../stores/app'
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
  return (
    <RailPage
      label={t('rail.pages.teams')}
      header={
        <RailPageHeader
          title={t('rail.pages.teams')}
          count={total}
          actions={
            <Button size="sm" disabled={!target} onClick={() => setCreating(true)}>
              {t('teams.add')}
            </Button>
          }
        />
      }
      toolbar={
        <RailPageToolbar>
          <RailPageSearch label={t('rail.teams.search')} value={query} onChange={setQuery} />
        </RailPageToolbar>
      }
    >
      {total === 0 && (
        <EmptyState
          icon={UsersRound}
          title={t('rail.teams.emptyTitle')}
          description={t('rail.teams.empty')}
        />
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
          accounts={chatAccounts(accounts)}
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
      <span
        aria-hidden
        className={cn(
          'size-[7px] flex-none rounded-full',
          needs ? 'bg-warning' : running ? 'bg-accent' : 'bg-muted-foreground/40'
        )}
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px]">{team.name}</div>
        <div className="truncate text-[12px] text-muted-foreground">
          {[roles, details].join(' — ')}
        </div>
      </div>
      {needs && (
        <span className="rounded bg-default px-1.5 text-[11px] text-muted-foreground">
          {t('rail.teams.needsYou')}
        </span>
      )}
      <Button variant="outline" size="sm" onClick={() => openTeam(team)}>
        {t('rail.teams.open')}
      </Button>
    </li>
  )
}
