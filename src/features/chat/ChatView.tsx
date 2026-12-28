/**
 * One session's chat (or its CLI view), or a new-session draft. Wires the
 * store to the header, transcript and composer. ⌘↵ (Ctrl+Enter)
 * allows and Esc denies the newest open permission card.
 */
import { Button } from '@/components/ui/button'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../lib/api'
import { hostOf, ownPath } from '../../lib/place'
import { useSettings } from '../../stores/settings'
import { useBreakpoint } from '../../lib/breakpoint'
import { pressed } from '../../lib/keyboard/shortcuts'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import {
  folderOf,
  draftAccount,
  canWorktree,
  draftParts,
  draftWorktree,
  compareOpen,
  findSession,
  focusedContent,
  hostOfTarget,
  sentMessages,
  targetKey,
  useApp,
  useAppQuiet,
  accountOf,
  accountsBeside,
  draftHost
} from '../../stores/app'
import { dueItems } from '../queue/due'
import { activity, agentTranscript } from './activity'
import { AgentBar, BackgroundStrip, ChatAgents, ProgressPanel, useAgentView } from './ActivityViews'
import { FollowUpList, useComposerQueue } from '../queue/FollowUps'
import { QueuedCard } from '../queue/QueuedCard'
import { CrewCard } from '../teams/CrewCard'
import { HandOverCard } from '../teams/HandOverCard'
import { TerminalView } from '../terminals/TerminalView'
import { ViewSwitch } from '../panes/ViewSwitch'
import { ChatHeader } from './ChatHeader'
import { DetailsCard, useBeside } from './DetailsCard'
import { SessionTabItems } from '../panes/SessionTabItems'
import { useChatAppearance } from '../../lib/chat-appearance'
import { useTerminalTheme } from '../../lib/terminal/colors'
import { forgetLink } from './appLink'
import { LinkBand } from './LinkBand'
import { ReadButton } from './ReadButton'
import { stopReading } from './readAloud'
import { GoalBand } from './GoalBand'
import { useHashRows } from './hashRows'
import { needPrs } from '../scm/prs'
import { Composer, type Options } from './Composer'
import { ChatTranscript } from './ChatTranscript'
import { ALargeSmallIcon, MessageSquare } from 'lucide-react'
import { ContextMenuItem } from '../../components/ui/context-menu'
import { EmptyState } from '../../components/ui/empty-state'
import { ChatEmpty } from './ChatEmpty'
import { StartMore, StartTitle } from './StartScreen'
import { ContinueHere } from './ContinueHere'
import { PonytailBand } from './PonytailBand'
import { failed as turnFailed } from '../activity/threads'
import { Announcer } from './Announcer'
import { questionsOf } from './questions'
import type { RewindTarget } from './rewind'
import { RewindDialog } from './RewindDialog'
import { CompareDialog, CompareItem } from '../compare/CompareDialog'
import { ChatFiles } from './chatFiles'
import { openAt } from '../files/open'
import { HandedOffNote } from './HandOff'
import { SwitchDialog } from './SwitchDialog'
import { LimitBar } from './LimitBar'
import { McpApp } from './mcp-app/McpApp'
import { McpTray } from './McpTray'
import { RestartBar } from './RestartBar'
import { RESTART_PROMPT } from './restartPrompt'
import { switchTargets } from './switchTargets'
import { quoteOf, type ReplyTarget } from './reply'
import { suggestionsFor } from './suggestions'
import { SuggestionChips } from './SuggestionChips'
import { buildTranscript, contextUse, type Item } from './transcript'
import { useFindKey } from './useFindKey'
import { cn } from '../../lib/cn'
import { useTour } from '../tours/useTour'
import { SetupNotice } from '../hooks/SetupNotice'
import { CreatingBody } from '../creating/CreatingBody'
import { useFollowUps, waiting } from '../../stores/followUps'
import { useLimits } from '../../stores/limits'
import { useCreating } from '../../stores/creating'
import { useHooks } from '../../stores/hooks'
import { RepoChips } from '../worktree/RepoChips'
import { AwayBar, MissedNote } from '../ssh/AwayBar'
import { PhoneWriting } from '../phone/PhoneWriting'
import { writingSender } from '../../lib/writing'
import { keepUnsent } from './unsent'
import { RunOn, runOn } from '../ssh/RunOn'
import { BranchFrom } from '../worktree/BranchFrom'
import { ParentChip } from '../sidebar/ParentChip'
import { draftLink } from '../links/draftLink'
import type { HooksView } from '../../lib/api'

/** A centered empty state for a chat, with an optional action. */
export function Empty({
  text,
  action
}: {
  text: string
  action?: { label: string; run: () => void }
}) {
  return <EmptyState icon={MessageSquare} title={text} action={action} />
}

/** Asks before an option change that would stop the running reply. */
export function ConfirmStop({
  open,
  onCancel,
  onOk
}: {
  open: boolean
  onCancel: () => void
  onOk: () => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent>
        <DialogTitle>{t('chat.confirmStop.title')}</DialogTitle>
        <DialogDescription>{t('chat.confirmStop.body')}</DialogDescription>
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onCancel} variant="ghost" size="sm">
            {t('chat.confirmStop.cancel')}
          </Button>
          <Button type="button" onClick={onOk} size="sm">
            {t('chat.confirmStop.ok')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Whether a project's hooks include a setup script, from its repo file or a local one. */
function hasSetup(view: HooksView | undefined): boolean {
  return !!view && (!!view.file?.setup || !!view.settings.localSetup?.trim())
}

/** Props: the session or draft to show, and whether it sits in a smaller pane. */
type Props = {
  content:
    | { kind: 'session'; id: string; view: 'chat' | 'cli' }
    | { kind: 'draft'; projectId: string }
    | { kind: 'creating'; id: string }
  /** In a split pane: no full header (the pane has its own header and footer). */
  compact: boolean
  /** A chat alone: its header is the window's top bar. */
  top?: boolean
}

/** The chat area for one session or draft. */
export function ChatView({ content, compact, top }: Props) {
  const { t } = useTranslation()
  const state = useAppQuiet(content.kind === 'session' ? [content.id] : [])
  // A worktree chat still being made; it becomes a session in this same view.
  const creation = useCreating((s) =>
    content.kind === 'creating' ? s.list[content.id] : undefined
  )
  const { draft, events, send, stop, answer, setOptions, jump, clearJump } = state
  const session = content.kind === 'session' ? findSession(state, content.id) : undefined
  const followUps = useComposerQueue(session)
  const waits = useLimits((s) => !!session && (!!s.waits[session.id] || !!s.switching[session.id]))
  const sessionEvents = session ? events[session.id] : undefined
  const items = useMemo(() => buildTranscript(sessionEvents ?? []), [sessionEvents])
  // What goes on beside the chat, and the subagent whose transcript is shown instead of it.
  const beside = useMemo(() => activity(sessionEvents ?? []), [sessionEvents])
  const shownAgent = useAgentView((s) => (session ? s.open[session.id] : undefined))
  const agent = beside.agents.find((a) => a.id === shownAgent)
  const agentItems = useMemo(() => agent && agentTranscript(agent), [agent])
  const context = useMemo(() => contextUse(sessionEvents ?? []), [sessionEvents])
  // Each finished turn's cost, for the ponytail band's chart.
  const turnCosts = useMemo(
    () => items.flatMap((i) => (i.kind === 'turn' && i.costUsd !== null ? [i.costUsd] : [])),
    [items]
  )
  // The model the CLI last said it runs (Claude's `system/init`).
  const reportedModel = useMemo(() => {
    const started = (sessionEvents ?? []).findLast((e) => e.event.type === 'session_started')?.event
    return started?.type === 'session_started' ? started.model : null
  }, [sessionEvents])
  // Option changes on a running session wait here for the user's OK (they stop the reply).
  const [pending, setPending] = useState<Partial<Options> | null>(null)
  const [comparing, setComparing] = useState(false)
  // The chat whose `/mcp` list is open.
  const [mcpFor, setMcpFor] = useState<string | null>(null)
  // The agent picked to go on with, until its dialog is answered.
  const [switching, setSwitching] = useState<{ accountId: string; model?: string | null }>()
  const [rewinding, setRewinding] = useState<RewindTarget | null>(null)
  const phone = useBreakpoint() === 'phone'
  const draftProject = content.kind === 'draft' ? content.projectId : null
  // Whose composer this is: a chat's, or its project's until it exists. A new chat's keeps its
  // creation's key, so what is being typed stays, with the caret, when the chat takes over.
  const composerId = content.kind === 'draft' ? content.projectId : content.id
  const composerKey = useCreating((s) => s.composers[composerId] ?? composerId)
  const creationId = creation?.id
  const writtenId = session?.id
  const onTyped = useMemo(
    () =>
      creationId
        ? (text: string, attachments: api.AttachmentSource[]) =>
            useCreating.getState().typed(creationId, { text, attachments })
        : writtenId
          ? writingSender((on) => void api.phoneTyping(writtenId, on).catch(() => {}))
          : undefined,
    [creationId, writtenId]
  )
  const onUnsent = useCallback(
    (text: string, attachments: api.AttachmentSource[]) =>
      keepUnsent(composerId, text, attachments),
    [composerId]
  )
  useTour('workspace', !!session && !compact)
  // The folder the chat works in (its worktree, else the project's) and its branch, for the
  // row under the composer.
  const placePath = useApp((s) => {
    const target = session ? { sessionId: session.id } : { projectId: draftProject ?? '' }
    return folderOf(s, target)
  })
  const placeBranch = useApp((s) => {
    const st =
      s.git[targetKey(session ? { sessionId: session.id } : { projectId: draftProject ?? '' })]
    return st && st !== 'loading' ? st.branch : (session?.branch ?? null)
  })
  const refreshGit = state.refreshGit
  // The worktree choice depends on the project's git state; read it now.
  useEffect(() => {
    if (draftProject) {
      void refreshGit({ projectId: draftProject })
    }
  }, [draftProject, refreshGit])
  // Whether the draft's project has a setup script (for the composer's box), read once shown.
  const hooksView = useHooks((s) => (draftProject ? s.views[draftProject] : undefined))
  useEffect(() => {
    if (draftProject) {
      // A project with no folder here has no hooks to show: the box just stays hidden.
      useHooks
        .getState()
        .load(draftProject)
        .catch(() => {})
    }
  }, [draftProject])

  // The newest open permission card, which the shortcuts answer (a question has its own keys);
  // none while a subagent's transcript hides it.
  const openRequest = useMemo(() => {
    if (agent) {
      return undefined
    }
    const open = items.findLast(
      (i) => i.kind === 'permission' && i.state === 'open' && !questionsOf(i.tool, i.input)
    )
    return open?.kind === 'permission' ? open.id : undefined
  }, [items, agent])
  const sessionId = content.kind === 'session' && content.view === 'chat' ? content.id : null
  // In a split, only the focused pane's chat takes the shortcuts.
  const focused = focusedContent(state)
  const takesKeys = !compact || (focused?.kind === 'session' && focused.id === sessionId)
  // Leaving the chat stops the reading.
  useEffect(() => () => stopReading(session?.id ?? 'none'), [session?.id])
  const hashRows = useHashRows(session?.projectId ?? draftProject, session?.id)
  const root = useRef<HTMLDivElement>(null)
  const find = useFindKey(root, takesKeys && !!sessionId)
  // The message being answered; it belongs to one chat.
  const [reply, setReply] = useState<{ sessionId: string; target: ReplyTarget } | null>(null)
  const sentTexts = useMemo(
    () =>
      items.flatMap((i) =>
        i.kind === 'user' && !i.from && i.text !== RESTART_PROMPT
          ? [quoteOf(i.text)?.rest ?? i.text]
          : []
      ),
    [items]
  )
  // Match terminal interface paints the chat in the terminal's colours (Orca).
  const matchTerminal = useChatAppearance().matchTerminal
  const term = useTerminalTheme()
  const terminalColors = matchTerminal
    ? ({
        background: term.background,
        color: term.foreground,
        '--chat-fg': term.foreground,
        '--chat-bg': term.background
      } as CSSProperties)
    : undefined
  // Cards already answered by a shortcut (the CLI confirms later), and when the
  // newest card last changed to one that was underneath an answered card; for one session.
  const keys = useRef({
    session: sessionId,
    answered: new Set<string>(),
    prev: undefined as string | undefined,
    since: 0
  })
  useEffect(() => {
    // Another session shown: its cards were never under this one's (request ids may repeat).
    if (keys.current.session !== sessionId) {
      keys.current = { session: sessionId, answered: new Set(), prev: undefined, since: 0 }
    }
    const k = keys.current
    if (k.prev && openRequest && k.prev !== openRequest) {
      k.since = Date.now()
    }
    k.prev = openRequest
    if (!sessionId || !openRequest || !takesKeys) {
      return
    }
    /** ⌘↵ / Ctrl+Enter allows, Esc denies, unless something else owns the key. */
    const onKey = (e: KeyboardEvent) => {
      const allow = pressed('allow', e)
      if ((!allow && e.key !== 'Escape') || e.isComposing || e.repeat) {
        return
      }
      // Settings or another screen hides the chat (it stays mounted): its card is out of sight.
      if (useApp.getState().screen !== 'work' || useSettings.getState().open) {
        return
      }
      // An open Radix menu or dialog owns these keys (Esc closes it).
      if (document.querySelector('[role="menu"],[role="dialog"]')) {
        return
      }
      const el = e.target instanceof Element ? e.target : null
      // In a text field other than this chat's composer, the keys belong to the field.
      if (
        el?.closest('input, textarea, select, [contenteditable]') &&
        !(el.closest('[data-composer]') && root.current?.contains(el))
      ) {
        return
      }
      // The composer's open @ or / menu owns Esc, and so does a bar that Esc closes.
      if (e.key === 'Escape' && (el?.getAttribute('aria-controls') || el?.closest('[data-esc]'))) {
        return
      }
      // Capture phase, so the composer never sends the ⌘↵ meant for the card.
      e.preventDefault()
      e.stopPropagation()
      // Answered already, or just slid into view after the card above it was
      // answered: a quick second press must not answer it unseen.
      if (k.answered.has(openRequest) || Date.now() - k.since < 300) {
        return
      }
      k.answered.add(openRequest)
      void answer(sessionId, openRequest, allow ? 'allow' : 'deny')
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [sessionId, openRequest, takesKeys, answer])

  // Esc leads from a subagent's transcript back to the chat, unless a menu or dialog owns it.
  const shownSession = agent && takesKeys ? sessionId : null
  useEffect(() => {
    if (!shownSession) {
      return
    }
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        useApp.getState().screen === 'work' &&
        !useSettings.getState().open &&
        !document.querySelector('[role="menu"],[role="dialog"]')
      ) {
        useAgentView.getState().show(shownSession, null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shownSession])
  const chatAgents = useMemo(
    () => ({
      agents: beside.agents,
      plans: beside.plans,
      onOpen: (id: string) => sessionId && useAgentView.getState().show(sessionId, id)
    }),
    [beside.agents, beside.plans, sessionId]
  )

  // The files its steps name open beside the chat; the panel they open in is not on a phone.
  const chatFiles = useMemo(
    () =>
      sessionId && placePath && !phone
        ? {
            root: ownPath(placePath),
            open: (path: string, line?: number) => openAt({ sessionId }, path, line)
          }
        : null,
    [sessionId, placePath, phone]
  )

  const idle = !!session && session.status !== 'running'
  const ideas = useMemo(
    () => (idle ? suggestionsFor(items, !!placeBranch) : []),
    [idle, items, placeBranch]
  )
  const unsent = useFollowUps((s) => !!session && waiting(s.list, session.id).length > 0)

  // The CLI view replaces the transcript and the composer alike.
  const cli = content.kind === 'session' && content.view === 'cli'
  // An agent's transcript and the terminal use the whole width.
  const mayDetail = !compact && !cli && !agent
  const replaced = useBeside(mayDetail ? session : undefined)

  if ((content.kind === 'session' && !session) || (content.kind === 'creating' && !creation)) {
    return <Empty text={t('chat.emptyPick')} />
  }

  const isDraft = content.kind === 'draft'
  const made = session ?? creation?.request
  const host = draftProject ? draftHost(state, draftProject) : undefined
  const account =
    draftProject && !host
      ? draftAccount(state, draftProject)
      : accountOf(state, (made ?? host)?.accountId)
  const accounts = host
    ? state.hostAccounts.filter((a) => hostOf(a.configDir) === host.id)
    : accountsBeside(state, account?.id)
  const running = session?.status === 'running'
  // A finished checklist goes with its turn; a chat whose CLI is gone has nothing running.
  const steps = running || beside.steps.some((x) => x.state !== 'done') ? beside.steps : []
  const alive = running || session?.status === 'idle'
  const tasks = alive ? beside.tasks : []
  const sentCount = items.filter((i) => i.kind === 'user').length
  /** How many messages were sent before the item `key` (an item's key is its event's place). */
  const sentBefore = (key: string) => sentMessages(sessionEvents?.slice(0, Number(key))).length
  const handingOff = !!session && state.continuing === session.id
  // Made on another device: read-only here, no CLI view.
  const remote = session?.originDevice ? session : null
  const details = replaced ? session : undefined
  const onHost = session && !remote ? hostOfTarget(state, { sessionId: session.id }) : null
  const queued = session ? state.queue.filter((q) => q.sessionId === session.id) : []
  // A team agent's pending hand-over shows as a card under its chat.
  const team = session
    ? (state.teams[session.projectId] ?? []).find((x) =>
        x.agents.some((a) => a.sessionId === session.id)
      )
    : undefined
  const role = team?.agents.find((a) => a.sessionId === session?.id)?.role
  const handOver = role ? team?.handovers.find((h) => h.from === role) : undefined
  const usage = account ? state.usage[account.id]?.usage : undefined
  /** A window's reset time from the latest reading (Unix ms), or null without one. */
  const resetOf = (key: 'five_hour' | 'seven_day') => {
    const ms = Date.parse(usage?.[`${key}_resets_at`] ?? '')
    return Number.isNaN(ms) ? null : ms
  }
  // A compared chat sends from the compare bar while it is open.
  const inCompare = !!session && compareOpen(state) && !!state.compare?.ids.includes(session.id)
  // Nothing to suggest where nothing can be sent, or something already waits to be.
  const suggested =
    cli || agent || remote || inCompare || waits || unsent || handingOff || steps.length > 0
      ? []
      : ideas
  const projectId = made?.projectId ?? draftProject
  const { model, effort, permissionMode } = made ?? draft
  const options: Options = { model, effort, permissionMode }
  const targets = switchTargets(accounts, state.status, account?.id ?? '', state.usage)
  // A saved chat is handed off (not mid-reply: the summary would miss its end);
  // a draft just changes its account.
  const onSwitch = creation
    ? undefined
    : session
      ? running || handingOff
        ? undefined
        : (accountId: string, model?: string | null) =>
            accountOf(state, accountId)?.client === session.client
              ? void state.handOff(session.id, accountId, model)
              : setSwitching({ accountId, model })
      : (accountId: string, model?: string | null) => {
          if (host) {
            runOn(projectId!, { id: host.id, accountId })
            return model === undefined ? undefined : void setOptions(null, { model })
          }
          void setOptions(null, model === undefined ? { accountId } : { accountId, model })
        }
  /** Sends a message of this chat once more, with its files. */
  const sendAgain =
    session && !remote
      ? (m: Extract<Item, { kind: 'user' }>) =>
          void send(
            { sessionId: session.id },
            m.text,
            m.attachments.flatMap((a) => (a.path ? [{ path: a.path }] : []))
          )
      : undefined
  const onOptions = (p: Partial<Options>) =>
    creation
      ? useCreating.getState().setOptions(creation.id, p)
      : running
        ? setPending(p)
        : // A draft keeps the account its options were picked for: another CLI has others.
          void setOptions(
            session?.id ?? null,
            isDraft && !host && account ? { accountId: account.id, ...p } : p
          )

  return (
    <div
      ref={root}
      // The zoom keys size the chat's text while focus is in here (lib/zoom).
      data-chat-root=""
      className="@container/chat flex min-h-0 flex-1 flex-col"
      style={terminalColors}
    >
      {session && (
        <Announcer
          chat={session.id}
          running={running}
          request={openRequest}
          failed={turnFailed(session, sessionEvents)}
        />
      )}
      {/* A new chat has only its question and the message box. */}
      {!compact && !isDraft && (
        <ChatHeader
          projectName={state.projects.find((p) => p.id === projectId)?.name ?? ''}
          title={made?.title ?? t('chat.newSession')}
          top={top}
          mayDetail={mayDetail}
          session={session}
          more={
            <>
              {/* Without a tab there is no tab menu: the terminal's items are here. */}
              {top && cli && session && <SessionTabItems id={session.id} view="cli" />}
              {!remote && <CompareItem onOpen={() => setComparing(true)} />}
              <ContextMenuItem onSelect={() => useSettings.getState().show('appearance')}>
                <ALargeSmallIcon aria-hidden />
                {t('chatMenu.textSize')}
              </ContextMenuItem>
            </>
          }
        >
          {remote ? (
            <span className="flex gap-2.5 text-[13px] text-muted-foreground">
              <span>{t('sidebar.fromOther')}</span>
              <span>{t('chat.remote.readOnly')}</span>
            </span>
          ) : session && cli ? (
            <ViewSwitch session={session} view="cli" />
          ) : null}
        </ChatHeader>
      )}
      <AwayBar host={onHost} running={running} />
      {details && (
        <div className="relative">
          <DetailsCard session={details} />
        </div>
      )}
      {cli ? (
        <TerminalView termKey={`cli:${content.id}`} />
      ) : creation ? (
        <CreatingBody creation={creation} />
      ) : isDraft ? (
        <StartTitle projectId={content.projectId} />
      ) : sessionEvents && items.length === 0 && !running ? (
        <ChatEmpty client={session?.client} />
      ) : (
        <ChatAgents value={chatAgents}>
          <ChatFiles value={chatFiles}>
            {agent && session && !cli && agentItems ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <AgentBar
                  agent={agent}
                  onBack={() => useAgentView.getState().show(session.id, null)}
                />
                <div className="flex min-h-0 flex-1">
                  <ChatTranscript
                    key={agent.id}
                    items={agentItems}
                    client={session.client}
                    running={agent.state === 'running'}
                    find={find}
                    onAnswer={() => {}}
                  />
                </div>
              </div>
            ) : (
              <div className={cn('flex min-h-0 flex-1', details && '@[900px]/chat:pr-[272px]')}>
                <ChatTranscript
                  items={items}
                  jumpTo={jump?.sessionId === content.id ? jump.index : undefined}
                  onJumped={clearJump}
                  client={session?.client ?? 'claude'}
                  running={running}
                  onUndo={
                    session && !remote
                      ? async (diffs) => {
                          await api.chatUndo(session.id, diffs)
                          void refreshGit({ sessionId: session.id })
                        }
                      : undefined
                  }
                  renderApp={
                    session && !remote
                      ? (app) => (
                          <McpApp sessionId={session.id} server={app.server} file={app.file} />
                        )
                      : undefined
                  }
                  renderAloud={
                    session
                      ? (key, text) => <ReadButton id={`${session.id}:${key}`} text={text} />
                      : undefined
                  }
                  onRewind={
                    session && !remote && !handingOff
                      ? (key) => {
                          // Counted in the history: one that went back to the queue isn't drawn.
                          const index = sentBefore(key)
                          const [, text] = sentMessages(sessionEvents)[index]
                          setRewinding({ sessionId: session.id, index, text })
                        }
                      : undefined
                  }
                  onFork={
                    session && !remote && !phone
                      ? (key) => {
                          // The copy ends at this answer: just before the next message, if there is one.
                          const next = sentMessages(sessionEvents)[sentBefore(key)]
                          void state.forkSession(session.id, next)
                        }
                      : undefined
                  }
                  onReply={
                    session && !remote && !inCompare
                      ? ({ own, text }) =>
                          setReply({
                            sessionId: session.id,
                            target: { agent: own ? null : t(`clients.${session.client}`), text }
                          })
                      : undefined
                  }
                  onSendAgain={sendAgain}
                  // A chat at its limit has its own bar, with what can be done.
                  onTryAgain={waits ? undefined : sendAgain}
                  find={find}
                  onAnswer={(id, d, a) => session && void answer(session.id, id, d, a)}
                  onPlan={(id, a) => session && void state.answerPlan(session.id, id, a)}
                  // The right panel the diff opens in is not drawn at phone width.
                  onOpenDiff={phone ? undefined : () => useApp.getState().showChanges()}
                />
              </div>
            )}
          </ChatFiles>
        </ChatAgents>
      )}
      {session && !cli && !remote && (
        <PhoneWriting key={`phone-${session.id}`} sessionId={session.id} />
      )}
      {running && !cli && <MissedNote host={onHost} />}
      {session && <SetupNotice sessionId={session.id} />}
      {session && <CrewCard session={session} className={replaced} />}
      {!cli && team && handOver && (
        <HandOverCard
          key={handOver.id}
          handOver={handOver}
          team={team}
          onSend={(to, text) => void state.sendHandOver(handOver.id, to, text)}
          onDismiss={() => void state.dismissHandOver(handOver.id)}
        />
      )}
      {!cli &&
        queued.map((q) => (
          <QueuedCard
            key={q.id}
            item={q}
            account={account?.name ?? ''}
            canSendNow={
              dueItems(
                [q],
                {
                  sessions: Object.values(state.sessions).flat(),
                  projects: state.projects,
                  status: state.status,
                  running: state.running
                },
                Infinity
              ).length > 0
            }
            lost={state.queueRetry[q.id]?.lost}
            onCancel={() => void state.cancelQueued(q.id)}
            onSendNow={() => void state.sendQueued(q, true)}
          />
        ))}
      {remote && !cli && <ContinueHere session={remote} />}
      {session && !cli && !remote && <LimitBar session={session} />}
      {session && !cli && !remote && <RestartBar session={session} />}
      {session && !cli && !remote && (
        <GoalBand
          session={session}
          onSend={(text) => void send({ sessionId: session.id }, text, [])}
        />
      )}
      {session && !cli && mcpFor === session.id && (
        <McpTray
          key={`mcp-${session.id}`}
          sessionId={session.id}
          running={running}
          onClose={() => setMcpFor(null)}
        />
      )}
      {session && !cli && !remote && <HandedOffNote session={session} />}
      {session && switching && (
        <SwitchDialog
          from={session.client}
          to={accountOf(state, switching.accountId)?.client ?? session.client}
          onGo={(here) =>
            here
              ? void state.switchClient(session.id, switching.accountId, switching.model ?? null)
              : void state.handOff(session.id, switching.accountId, switching.model)
          }
          onClose={() => setSwitching(undefined)}
        />
      )}
      {session && account?.client === 'claude' && !cli && !remote && !inCompare && (
        <PonytailBand
          sessionId={session.id}
          running={running}
          turnCosts={turnCosts}
          onSend={(text) => void send({ sessionId: session.id }, text, [])}
        />
      )}
      {!cli && steps.length > 0 && <ProgressPanel steps={steps} />}
      {session && !cli && tasks.length > 0 && (
        <BackgroundStrip tasks={tasks} agents={beside.agents} onOpen={chatAgents.onOpen} />
      )}
      {session && !cli && !remote && !inCompare && <FollowUpList session={session} />}
      {session && suggested.length > 0 && (
        <SuggestionChips
          items={suggested}
          onSend={(text) => void send({ sessionId: session.id }, text, [])}
        />
      )}
      {content.kind === 'draft' && <LinkBand projectId={content.projectId} />}
      {!cli && !remote && !inCompare && (
        <Composer
          followUps={followUps}
          key={composerKey}
          place={placePath && !host ? { path: ownPath(placePath), branch: placeBranch } : undefined}
          account={account}
          accounts={accounts}
          isDraft={isDraft}
          initialText={creation ? creation.typed.text : state.prefill[composerId]}
          initialFiles={
            creation
              ? creation.typed.attachments.flatMap((a) => ('path' in a ? [a.path] : []))
              : state.prefillFiles[composerId]
          }
          onTyped={onTyped}
          onUnsent={creation ? undefined : onUnsent}
          onLeave={
            session || content.kind === 'draft'
              ? (text, files) => state.keepTyped(composerId, text, files)
              : undefined
          }
          placeholder={
            creation && t(creation.error ? 'creating.retryToSend' : 'creating.placeholder')
          }
          blocked={!!creation?.error}
          id={composerId}
          running={running}
          options={options}
          context={context}
          onSend={async (text, attachments) => {
            if (creation) {
              useCreating.getState().queue(creation.id, { text, attachments })
              return true
            }
            // Used once, or it would be back after a look at another tab. Before the send, which
            // takes a while: what is typed and left meanwhile stays.
            state.clearPrefill(composerId)
            if (content.kind === 'draft') {
              forgetLink(content.projectId)
            }
            return send(
              content.kind === 'draft'
                ? { draftProjectId: content.projectId }
                : { sessionId: content.id },
              text,
              attachments
            )
          }}
          pickFiles={api.attachmentsPick}
          stageFile={api.attachmentsStage}
          files={() =>
            api.gitFiles(session ? { sessionId: session.id } : { projectId: projectId ?? '' })
          }
          hash={phone ? undefined : hashRows}
          onHash={() => projectId && needPrs(projectId)}
          // Claude and OpenCode always report commands; another CLI has a `/` menu once it does.
          commands={
            account &&
            (state.cliCommands[account.id] ??
              (account.client === 'claude' || account.client === 'open_code' ? null : undefined))
          }
          cliOptions={account ? state.cliOptions[account.id] : undefined}
          reportedModel={reportedModel}
          draftsFor={creation || phone ? undefined : (projectId ?? undefined)}
          targets={creation ? undefined : targets}
          onSwitch={onSwitch}
          handingOff={handingOff}
          onFork={
            session && !phone && !handingOff && (running ? sentCount > 1 : sentCount > 0)
              ? () =>
                  // The turn in progress is left out: only finished turns can be copied.
                  void state.forkSession(
                    session.id,
                    running ? sentMessages(sessionEvents).at(-1) : undefined
                  )
              : undefined
          }
          onMcp={
            session && !phone && (session.client === 'claude' || session.client === 'codex')
              ? () => setMcpFor(session.id)
              : undefined
          }
          onClear={
            session && !phone && !running && !handingOff && !team && sentCount > 0
              ? () => void state.clearChat(session.id)
              : undefined
          }
          goals={account?.client === 'codex' && !team}
          onSide={
            session && !phone
              ? (text, attachments) => state.askSide(session.id, text, attachments)
              : undefined
          }
          reply={reply && reply.sessionId === session?.id ? reply.target : null}
          onReplyDone={() => setReply(null)}
          sent={sentTexts}
          onStop={() => session && void stop(session.id)}
          onOptions={onOptions}
          onAccount={(accountId) => onSwitch?.(accountId)}
          queue={
            session && account?.client === 'claude'
              ? {
                  windows: [
                    { window: 'five_hour', resetsAt: resetOf('five_hour') },
                    { window: 'seven_day', resetsAt: resetOf('seven_day') }
                  ],
                  onQueue: (text, w, at) => state.queuePrompt(session.id, text, w, at)
                }
              : undefined
          }
          setup={
            // Scripts of the project are for this computer.
            draftProject && !host && draftWorktree(state, draftProject) && hasSetup(hooksView)
              ? {
                  on: state.draft.runSetup ?? hooksView?.settings.setupPolicy !== 'skip',
                  onToggle: () =>
                    void setOptions(null, {
                      runSetup: !(
                        state.draft.runSetup ?? hooksView?.settings.setupPolicy !== 'skip'
                      )
                    })
                }
              : undefined
          }
          below={
            draftProject &&
            draftWorktree(state, draftProject) && <RepoChips projectId={draftProject} />
          }
          above={draftProject && <ParentChip projectId={draftProject} />}
          link={draftProject ? draftLink(draftProject, state.draft) : undefined}
          worktree={
            draftProject &&
            !draftParts(draft, draftProject).choice?.at &&
            (state.git[`p:${draftProject}`] !== null || state.repos[draftProject]?.length)
              ? {
                  on: draftWorktree(state, draftProject),
                  disabled: !canWorktree(state, draftProject),
                  onToggle: () => {
                    // Without a worktree of its own it works in the folder here.
                    if (host) {
                      runOn(draftProject, undefined)
                    }
                    void setOptions(null, { useWorktree: !draftWorktree(state, draftProject) })
                  },
                  from: (message) => (
                    <>
                      <BranchFrom projectId={draftProject} message={message} />
                      {/* shortcut: a folder of several repositories runs here only, until a host can hold one. */}
                      {!state.repos[draftProject]?.length && <RunOn projectId={draftProject} />}
                    </>
                  )
                }
              : undefined
          }
        />
      )}
      {draftProject && <StartMore projectId={draftProject} />}
      {comparing && projectId && (
        <CompareDialog
          projectId={projectId}
          accountId={account?.id}
          onClose={() => setComparing(false)}
        />
      )}
      {rewinding && <RewindDialog target={rewinding} onClose={() => setRewinding(null)} />}
      <ConfirmStop
        open={pending !== null}
        onCancel={() => setPending(null)}
        onOk={() => {
          if (pending) {
            void setOptions(session?.id ?? null, pending)
          }
          setPending(null)
        }}
      />
    </div>
  )
}
