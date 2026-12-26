/**
 * The sidebar: a top row that drags the window (with room for the macOS
 * traffic lights) and holds the panes and hide buttons, New chat, search (⌘K), a
 * "Projects" heading with "+" to add one, projects with their teams,
 * sessions (laid out by `arrange`: pinned first, nested, in sections, with
 * Settled and Archived folds; side chats only while searching, their main
 * chat's row counts them), terminals and saved commands (⌘1–9 jumps to the
 * first nine: sessions first, then terminals and commands), and the profile
 * button. The heading's menu changes the list to "Latest first": the chats of every project in
 * one list (`latest`), with Working, Snoozed and Settled folds and no sections, teams or dragging.
 * Every chat row has the chat right-click menu.
 */
import { SetupNotice } from '../accounts/SetupNotice'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { cn } from '../../lib/cn'
import { useBreakpoint } from '../../lib/breakpoint'
import { useSidebar } from '../../stores/sidebar'
import { ProfileMenu } from './ProfileMenu'
import { Button } from '../../components/ui/button'
import { Tip } from '../../components/ui/tooltip'
import { pressed, pressedDigit, useKeyText } from '../../lib/keyboard/shortcuts'
import { isMac } from '../../lib/platform'
import { Kbd } from '../../components/Kbd'
import { PlusIcon, SearchIcon } from '../../components/icons'
import {
  messagesSearch,
  type SavedCommand,
  type Session,
  type SidebarSection,
  type Team
} from '../../lib/api'
import { focusedContent, noRepo, runsAlone, useApp, accountOf } from '../../stores/app'
import { allTabs } from '../../stores/layout'
import { NewTeamDialog } from '../teams/NewTeamDialog'
import { TeamsSection, teamSessionIds } from '../teams/TeamsSection'
import { dragContent } from '../panes/drag'
import { failed as turnFailed } from '../activity/threads'
import { activity } from '../chat/activity'
import { AgentRow, useAgentView } from '../chat/ActivityViews'
import { buildTranscript, sessionLine, type TimedEvent } from '../chat/transcript'
import { CreatingRows } from '../creating/CreatingRows'
import { MessageHits } from './MessageHits'
import { OtherWorktrees } from './OtherWorktrees'
import { ProjectGroup, SettledFold } from './ProjectGroup'
import { isSettled, useNow } from './settled'
import { failedChecks, usePrs } from '../scm/prs'
import { SessionRow } from './SessionRow'
import { ChatMenu } from './ChatMenu'
import { SectionHeading } from './SectionHeading'
import { useSelection } from './selection'
import { arrange, hold, latest, type Entry, type Latest } from './arrange'
import { isSnoozed } from './snooze'
import { ViewMenu } from './ViewMenu'
import { CommandRow, TerminalRow } from './TermRow'
import { VirtualizedList } from '../../components/ui/virtualized-list'
import { ProjectDragArea } from './ProjectDrag'
import { GettingStartedRow } from '../onboarding/GettingStarted'
import { ActivityBell, AgentsOptions } from '../activity/ActivityHeader'
import { AgentsList } from '../activity/AgentsList'
import { useActivityPrefs } from '../activity/prefs'

/** Opens a new chat of the project. */
function newChat(projectId: string) {
  // A child chat's draft given up for a plain one.
  useApp.getState().detachDraft()
  void useApp.getState().open({ kind: 'draft', projectId })
}

/** What a ⌘n shortcut opens. */
type Target =
  | { kind: 'session'; id: string }
  | { kind: 'command'; id: string }
  | { kind: 'terminal'; id: string }

/** The status line for a session's loaded events; null before its history is loaded. */
function useLine(events: TimedEvent[] | undefined) {
  return useMemo(() => (events ? sessionLine(buildTranscript(events)) : null), [events])
}

/** Whether a loaded history has an open permission question, cached per events array. */
const askingCache = new WeakMap<TimedEvent[], boolean>()
function asking(events: TimedEvent[] | undefined): boolean {
  if (!events) {
    return false
  }
  let v = askingCache.get(events)
  if (v === undefined) {
    v = sessionLine(buildTranscript(events))?.kind === 'needs'
    askingCache.set(events, v)
  }
  return v
}

/** The time of the last turn end in a loaded history, if any. */
function lastTurnEnd(events: TimedEvent[] | undefined): number | null {
  for (let i = (events?.length ?? 0) - 1; i >= 0; i--) {
    if (events![i].event.type === 'turn_end') {
      return events![i].at
    }
  }
  return null
}

/** A row with its own memoized status line, and how many side chats its session has. */
function Row(props: {
  session: Session
  shortcut: number | null
  sideChats?: number
  depth?: number
  kids?: number
  /** Its project's name, in "Latest first". */
  project?: string
}) {
  const selected = useSelection((s) => s.ids.includes(props.session.id))
  const folded = useSelection((s) => s.folded.includes(props.session.id))
  // Narrow selectors: a row re-renders only when its own session's events change.
  const sessionEvents = useApp((s) => s.events[props.session.id])
  const account = useApp((s) => accountOf(s, props.session.accountId))
  const active = useApp((s) => {
    const c = focusedContent(s)
    return c?.kind === 'session' && c.id === props.session.id
  })
  const open = useApp((s) => s.open)
  // The queue is sorted by send time, so the first match is the earliest.
  const queuedAt = useApp((s) => s.queue.find((q) => q.sessionId === props.session.id)?.runAfter)
  const line = useLine(sessionEvents)
  const alive = props.session.status === 'running' || props.session.status === 'idle'
  const subagents = useMemo(
    () =>
      alive && sessionEvents
        ? activity(sessionEvents).agents.filter((a) => a.state === 'running')
        : [],
    [alive, sessionEvents]
  )
  const failed = usePrs((s) =>
    failedChecks(s.byProject[props.session.projectId]?.[props.session.branch ?? ''])
  )
  // No loaded history: an idle session's last activity is the best end time we have.
  const endedAt =
    lastTurnEnd(sessionEvents) ??
    (props.session.status !== 'running' ? props.session.lastActivityAt : null)
  return (
    <ChatMenu session={props.session}>
      {/* A plain wrapper takes the menu's trigger props, so the row needs no ref. */}
      <div>
        <SessionRow
          session={props.session}
          depth={props.depth}
          project={props.project}
          account={account}
          line={line}
          shortcut={props.shortcut}
          queuedAt={queuedAt}
          lastTurnEndedAt={endedAt}
          failed={turnFailed(props.session, sessionEvents)}
          failedChecks={failed}
          onChecks={() =>
            void open({ kind: 'session', id: props.session.id, view: 'chat' }).then(() =>
              useApp.getState().showPanelItem('changes')
            )
          }
          sideChats={props.sideChats}
          active={active}
          kids={props.kids}
          folded={folded}
          onFold={() => useSelection.getState().toggleFold(props.session.id)}
          selected={selected}
          onSelect={(e) => {
            if (!useSelection.getState().click(props.session.id, e)) {
              void open({ kind: 'session', id: props.session.id, view: 'chat' })
            }
          }}
          // A side chat (listed by a search) opens in its main chat's panel, never in a pane.
          onDragStart={
            props.session.parentSessionId
              ? undefined
              : (e) => dragContent(e, { kind: 'session', id: props.session.id, view: 'chat' })
          }
        />
        {subagents.map((a) => (
          <AgentRow
            key={a.id}
            agent={a}
            className="mx-2 w-[calc(100%-16px)] pl-7 text-[13px]"
            onOpen={() => {
              useAgentView.getState().show(props.session.id, a.id)
              void open({ kind: 'session', id: props.session.id, view: 'chat' })
            }}
          />
        ))}
      </div>
    </ChatMenu>
  )
}

const NO_TEAMS: Team[] = []
const NO_SESSIONS: Session[] = []
const NO_SECTIONS: SidebarSection[] = []

/** A project's teams, wired to the store; agents with an open permission question count as waiting. */
function ProjectTeams({ projectId }: { projectId: string }) {
  const teams = useApp((s) => s.teams[projectId] ?? NO_TEAMS)
  const sessions = useApp((s) => s.sessions[projectId] ?? NO_SESSIONS)
  const accounts = useApp((s) => s.accounts)
  const open = useApp((s) => s.open)
  const openTeam = useApp((s) => s.openTeam)
  // Only the team agents' events, so other sessions streaming don't re-render this.
  const agentEvents = useApp(
    useShallow((s) => teams.flatMap((t) => t.agents.map((a) => s.events[a.sessionId])))
  )
  const needs = useMemo(() => {
    const ids = teams.flatMap((t) => t.agents.map((a) => a.sessionId))
    return new Set(
      ids.filter((_, i) => {
        const ev = agentEvents[i]
        return !!ev && sessionLine(buildTranscript(ev))?.kind === 'needs'
      })
    )
  }, [teams, agentEvents])
  return (
    <TeamsSection
      teams={teams}
      sessions={sessions}
      accounts={accounts}
      needs={needs}
      onOpenTeam={openTeam}
      onOpenAgent={(id) => void open({ kind: 'session', id, view: 'chat' })}
    />
  )
}

/** A project's open terminals and saved commands; nothing when it has none (new ones start from the chat's options). */
function TermsSection(props: {
  commands: SavedCommand[]
  terminals: { id: string; name?: string }[]
  /** Every open terminal of the project, so numbering does not change while searching. */
  allTerminals: { id: string }[]
  shortcut: (kind: 'command' | 'terminal', id: string) => number | null
}) {
  const { t } = useTranslation()
  if (props.commands.length + props.terminals.length === 0) {
    return null
  }
  return (
    <>
      <div className="px-3.5 pt-2.5 pb-1 text-[12px] text-faint">{t('sidebar.terminals')}</div>
      {props.commands.map((c) => (
        <CommandRow key={c.id} command={c} shortcut={props.shortcut('command', c.id)} />
      ))}
      {props.terminals.map((x) => (
        <TerminalRow
          key={x.id}
          id={x.id}
          name={x.name}
          n={props.allTerminals.indexOf(x) + 1}
          shortcut={props.shortcut('terminal', x.id)}
        />
      ))}
    </>
  )
}

/** A folded row (no ⌘n number). */
const entryRow = (r: Entry, sideCount: Map<string, number>, project?: string) => (
  <Row
    key={r.session.id}
    session={r.session}
    depth={r.depth}
    kids={r.kids}
    project={project}
    shortcut={null}
    sideChats={sideCount.get(r.session.id)}
  />
)

/** The sidebar column. */
/** A session row's key; module-level so the windowed list sees the same function every render. */
const entryKey = (r: Entry) => r.session.id

/**
 * A run of session rows. Long runs are windowed against the sidebar's one scroller (several
 * lists can share it; each measures its own offset in it).
 */
function SessionRows(props: {
  rows: Entry[]
  scroller: HTMLDivElement | null
  sideCount: Map<string, number>
  shortcut: (id: string) => number | null
  /** The name each row says its project has, in "Latest first". */
  projectOf?: (s: Session) => string | undefined
}) {
  return (
    <VirtualizedList
      rows={props.rows}
      getRowKey={entryKey}
      scrollElement={props.scroller}
      estimateRowHeightPx={52}
      renderRow={(r) => (
        <Row
          key={r.session.id}
          session={r.session}
          depth={r.depth}
          kids={r.kids}
          project={props.projectOf?.(r.session)}
          shortcut={props.shortcut(r.session.id)}
          sideChats={props.sideCount.get(r.session.id)}
        />
      )}
    />
  )
}

export function Sidebar() {
  const { t } = useTranslation()
  const projects = useApp((s) => s.projects)
  const accounts = useApp((s) => s.accounts)
  const openAt = useApp((s) => s.openAt)
  const sessions = useApp((s) => s.sessions)
  const commands = useApp((s) => s.commands)
  const terminals = useApp((s) => s.terminalsByProject)
  const runCommand = useApp((s) => s.runCommand)
  const [teaming, setTeaming] = useState<string | null>(null)
  const teamingNoRepo = useApp((s) => !!teaming && noRepo(s, teaming))
  const teams = useApp((s) => s.teams)
  const sections = useApp((s) => s.sections)
  const createTeam = useApp((s) => s.createTeam)
  const selected = useApp(focusedContent)
  const open = useApp((s) => s.open)
  const addProject = useApp((s) => s.addProject)
  const [query, setQuery] = useState('')
  // The scroller as state: the windowed session lists need it once it is attached.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const search = useRef<HTMLInputElement>(null)
  // The sidebar bell swaps the project list for the Agents list (Orca's activity view).
  const agents = useActivityPrefs((p) => p.body === 'agents')
  // At phone width the sidebar is the drawer, which is never collapsed.
  const phone = useBreakpoint() === 'phone'
  const collapsed = useSidebar((s) => s.collapsed) && !phone
  // A search always lists by project, with archived chats and terminals too.
  const newest = useSidebar((s) => s.view === 'latest') && !query.trim()

  const now = useNow()
  // Sessions that must stay visible: open in any tab (focused or not) or with a queued prompt
  // (folding would hide its clock).
  const keep = useApp(
    useShallow((s) => [
      ...Object.values(s.layouts).flatMap((l) =>
        allTabs(l).flatMap((c) => (c.kind === 'session' ? [c.id] : []))
      ),
      ...s.queue.map((q) => q.sessionId)
    ])
  )
  // Idle sessions over 24 h old; only these need an open-question check before folding.
  const stale = useMemo(
    () =>
      Object.values(sessions)
        .flat()
        .filter((s) => isSettled(s, false, now))
        .map((s) => s.id),
    [sessions, now]
  )
  const askingIds = useApp(useShallow((s) => stale.filter((id) => asking(s.events[id]))))
  /** In "Latest first": the chats that wait for an answer, or have an agent at work in a terminal. */
  const inTerminal = (s: ReturnType<typeof useApp.getState>, id: string) => s.titles[`cli:${id}`]
  const waiting = useApp(
    useShallow((s) =>
      newest
        ? Object.values(s.sessions)
            .flat()
            .filter((x) => inTerminal(s, x.id) === 'permission' || asking(s.events[x.id]))
            .map((x) => x.id)
        : []
    )
  )
  const working = useApp(
    useShallow((s) =>
      newest
        ? Object.values(s.sessions)
            .flat()
            .filter((x) => x.status === 'running' || inTerminal(s, x.id) === 'working')
            .map((x) => x.id)
        : []
    )
  )
  // Make sure every project's branch is known for the cards' second line.
  useEffect(() => {
    for (const p of projects) {
      if (p.path) {
        void useApp.getState().refreshGit({ projectId: p.id })
      }
    }
  }, [projects])

  const folded = useSelection((s) => s.folded)
  // Rows in the order shown, filtered by the search text (terminals have no text to match).
  // Old idle sessions fold into "Settled" unless searching or selected.
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return projects.map((p) => {
      // Team agents show under their team, not again as plain sessions.
      const inTeams = teamSessionIds(teams[p.id] ?? [])
      const list = sessions[p.id] ?? []
      // Side chats show in their main chat's panel; only a search lists them (one whose main
      // chat isn't here yet, say mid-sync, keeps its row).
      const ids = new Set(list.map((s) => s.id))
      const side = (s: Session) => !!s.parentSessionId && ids.has(s.parentSessionId)
      const sideCount = new Map<string, number>()
      for (const s of list.filter(side)) {
        sideCount.set(s.parentSessionId!, (sideCount.get(s.parentSessionId!) ?? 0) + 1)
      }
      const all = list.filter(
        (s) => !inTeams.has(s.id) && (q ? s.title.toLowerCase().includes(q) : !side(s))
      )
      const folds = (s: Session) =>
        !keep.includes(s.id) && isSettled(s, askingIds.includes(s.id), now)
      const away = (s: Session) => isSnoozed(s, now)
      return {
        project: p,
        all,
        ...arrange(all, sections[p.id] ?? NO_SECTIONS, !!q, folds, folded, away),
        sideCount,
        commands: (commands[p.id] ?? []).filter(
          (c) => runsAlone(c) && (!q || [c.label, c.command].join('\n').toLowerCase().includes(q))
        ),
        terminals: q ? [] : (terminals[p.id] ?? [])
      }
    })
  }, [
    projects,
    sessions,
    sections,
    commands,
    terminals,
    teams,
    query,
    keep,
    askingIds,
    now,
    folded
  ])
  const ordered = useMemo(
    () =>
      latest(newest ? shown.flatMap((g) => g.all) : [], {
        asks: (s) => waiting.includes(s.id),
        works: (s) => working.includes(s.id),
        folds: (s) => !keep.includes(s.id) && isSettled(s, false, now),
        snoozed: (s) => isSnoozed(s, now)
      }),
    [newest, shown, waiting, working, keep, now]
  )
  // Rows that move by themselves would take a click meant for another: none does under the pointer.
  const [held, setHeld] = useState<Latest | null>(null)
  const flat = useMemo(() => (held ? hold(held, ordered) : ordered), [held, ordered])
  const sideCounts = useMemo(() => new Map(shown.flatMap((g) => [...g.sideCount])), [shown])
  const nameOf = (s: Session) => projects.find((p) => p.id === s.projectId)?.name
  // ⌘1–9: every session shown first, then terminals and commands.
  const firstNine = useMemo<Target[]>(
    () =>
      [
        ...(newest
          ? [...flat.rows, ...flat.working]
          : shown.flatMap((g) => [...g.rows, ...g.groups.flatMap((x) => x.rows)])
        ).map((r) => ({ kind: 'session' as const, id: r.session.id })),
        ...(newest ? [] : shown).flatMap((g) => [
          ...g.commands.map((c) => ({ kind: 'command' as const, id: c.id })),
          ...g.terminals.map((x) => ({ kind: 'terminal' as const, id: x.id }))
        ])
      ].slice(0, 9),
    [shown, newest, flat]
  )
  // A Shift-click's range follows the rows on screen (not the closed folds).
  useEffect(() => {
    const lists = newest
      ? [[...flat.rows, ...flat.working]]
      : shown.map((g) => [...g.rows, ...g.groups.flatMap((x) => x.rows)])
    useSelection.setState({ order: lists.map((l) => l.map((r) => r.session.id)) })
  }, [shown, newest, flat])
  const searchKeys = useKeyText('jump')
  const newKeys = useKeyText('newChat')
  const here = useApp((s) => s.projects.find((p) => p.id === s.activeProject && p.path))
  /** The ⌘n number of a row, or null past the ninth. */
  const shortcut = (kind: Target['kind'], id: string) => {
    const n = firstNine.findIndex((x) => x.kind === kind && x.id === id)
    return n !== -1 ? n + 1 : null
  }

  useEffect(() => {
    /** Esc clears the selection; ⌘N starts a chat, ⌘1–9 opens the nth session shown. */
    const onKey = (e: KeyboardEvent) => {
      // An open menu or dialog takes its own Esc.
      if (e.key === 'Escape' && !e.defaultPrevented) {
        useSelection.getState().clear()
      }
      const project = useApp.getState().activeProject
      // Off macOS a terminal's program has its own use for Ctrl and a letter.
      const inShell = !isMac && (e.target as Element | null)?.closest?.('.xterm')
      if (pressed('newChat', e) && project !== null && !inShell) {
        e.preventDefault()
        newChat(project)
      }
      const target = firstNine[pressedDigit(e) - 1]
      if (target) {
        e.preventDefault()
        if (target.kind === 'session') {
          void open({ ...target, view: 'chat' })
        } else if (target.kind === 'command') {
          void runCommand(target.id)
        } else {
          void open(target)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [firstNine, open, runCommand])

  // 268 px (200 at tablet width); fills the drawer at phone width. Collapsing sets the outer width to 0 at once (no animation).
  return (
    <aside
      inert={collapsed}
      className={cn(
        // On the shell frame: the workspace card's own border is the seam.
        'flex-none overflow-hidden bg-shell-frame max-sm:min-w-0 max-sm:flex-1 max-sm:bg-background-secondary',
        collapsed ? 'w-0' : 'w-[268px] max-lg:w-[200px] max-sm:w-auto'
      )}
    >
      <div className="flex h-full w-[268px] flex-col max-lg:w-[200px] max-sm:w-full">
        {/* No title strip: this row drags the window and holds the fixed window buttons
            (WindowButtons). Phone width has the strip instead. */}
        <div data-tauri-drag-region className="h-app-header flex-none max-sm:hidden" />
        {/* The project on screen gets the chat; one without its folder here can't. */}
        {here && (
          <div className="px-2.5 pb-2 max-sm:pt-2.5">
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              data-tour="new-session"
              title={newKeys || undefined}
              onClick={() => newChat(here.id)}
            >
              <PlusIcon aria-hidden />
              {t('sidebar.newSession')}
            </Button>
          </div>
        )}
        <div className="flex items-center px-2.5 pb-1 max-sm:pt-2.5">
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-[7px] border border-input px-2.5 py-1.5 text-faint focus-within:border-attention">
            <SearchIcon />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('sidebar.search')}
              aria-label={t('sidebar.search')}
              className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-faint"
            />
            {searchKeys && <Kbd>{searchKeys}</Kbd>}
          </label>
        </div>
        <SetupNotice />
        <div className="flex items-center px-3.5 pt-2 text-[12px] text-faint">
          <ViewMenu />
          <span className="flex-1" />
          <ActivityBell />
          {agents && <AgentsOptions />}
          <Tip label={t('sidebar.addProject')}>
            <button
              type="button"
              aria-label={t('sidebar.addProject')}
              onClick={() => void addProject()}
              className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground"
            >
              <PlusIcon />
            </button>
          </Tip>
        </div>
        {agents && <AgentsList />}
        {/* Unselectable: a right-click would otherwise select the word under it. */}
        <div
          ref={setScroller}
          data-tour="chats"
          className={cn('min-h-0 flex-1 overflow-y-auto pb-2 select-none', agents && 'hidden')}
        >
          {newest && (
            <div onPointerEnter={() => setHeld(ordered)} onPointerLeave={() => setHeld(null)}>
              {projects.map((p) => (
                <CreatingRows key={p.id} projectId={p.id} />
              ))}
              <SessionRows
                rows={flat.rows}
                scroller={scroller}
                sideCount={sideCounts}
                shortcut={(id) => shortcut('session', id)}
                projectOf={nameOf}
              />
              <SettledFold
                open
                label={t('sidebar.workingFold', { count: flat.working.length })}
                rows={flat.working.map((r) => entryRow(r, sideCounts, nameOf(r.session)))}
              />
              <SettledFold
                label={t('sidebar.snoozed', { count: flat.snoozed.length })}
                rows={flat.snoozed.map((r) => entryRow(r, sideCounts, nameOf(r.session)))}
              />
              <SettledFold
                rows={flat.settled.map((r) => entryRow(r, sideCounts, nameOf(r.session)))}
              />
            </div>
          )}
          <ProjectDragArea projects={projects} enabled={!query.trim()}>
            {(newest ? [] : shown).map(
              ({
                project,
                rows,
                settled,
                groups,
                snoozed,
                archived,
                sideCount,
                commands: saved,
                terminals: shells
              }) => (
                <ProjectGroup
                  key={project.id}
                  project={project}
                  drafting={selected?.kind === 'draft' && selected.projectId === project.id}
                  onNewSession={() => newChat(project.id)}
                  onNewTeam={() => setTeaming(project.id)}
                >
                  {project.path && !query.trim() && <ProjectTeams projectId={project.id} />}
                  {!query.trim() && <CreatingRows projectId={project.id} />}
                  <SessionRows
                    rows={rows}
                    scroller={scroller}
                    sideCount={sideCount}
                    shortcut={(id) => shortcut('session', id)}
                  />
                  {project.path && !query.trim() && <OtherWorktrees projectId={project.id} />}
                  <SettledFold rows={settled.map((r) => entryRow(r, sideCount))} />
                  {groups.map(({ section, rows: inSection }) => (
                    <div key={section.id}>
                      <SectionHeading section={section} />
                      <SessionRows
                        rows={inSection}
                        scroller={scroller}
                        sideCount={sideCount}
                        shortcut={(id) => shortcut('session', id)}
                      />
                    </div>
                  ))}
                  <SettledFold
                    label={t('sidebar.snoozed', { count: snoozed.length })}
                    rows={snoozed.map((r) => entryRow(r, sideCount))}
                  />
                  <SettledFold
                    label={t('chatMenu.archived', { count: archived.length })}
                    rows={archived.map((r) => entryRow(r, sideCount))}
                  />
                  <TermsSection
                    commands={saved}
                    terminals={shells}
                    allTerminals={terminals[project.id] ?? []}
                    shortcut={shortcut}
                  />
                </ProjectGroup>
              )
            )}
          </ProjectDragArea>
          <MessageHits
            query={query}
            search={messagesSearch}
            projectName={(id) => projects.find((p) => p.id === id)?.name ?? ''}
            onOpen={(id, seq) => void openAt(id, seq)}
          />
        </div>
        <div className="flex-none pb-1.5">
          <GettingStartedRow />
        </div>
        {teaming && (
          <NewTeamDialog
            projectId={teaming}
            noRepo={teamingNoRepo}
            accounts={accounts}
            onCreate={createTeam}
            onClose={() => setTeaming(null)}
          />
        )}
        {/* Wider windows have it at the app rail's foot. */}
        {phone && (
          <div className="border-t border-border">
            <ProfileMenu />
          </div>
        )}
      </div>
    </aside>
  )
}
