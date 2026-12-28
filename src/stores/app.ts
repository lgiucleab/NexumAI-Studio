/**
 * The app's state: accounts, projects, sessions and every session's events,
 * each project's pane layout, terminals and saved commands, plus the actions
 * the window calls. Components read this store and call its
 * actions; only this file talks to the backend API.
 */
import { saveProjectPrefs, savedProjectPrefs, type ProjectPrefs } from '../lib/project-prefs'
import { useBrowserPrefs } from '../lib/browserPrefs'
import { useOwnHistory } from '../lib/terminal/history'
import { arrayMove } from '@dnd-kit/sortable'
import { toast } from 'sonner'
import { hostOf } from '../lib/place'
import { errorText, toastError, toastLeftOut } from '../lib/toast'
import { listen } from '@tauri-apps/api/event'
import { z } from 'zod'
import * as s from '../lib/bindings.zod'
import { listenTo } from '../lib/ipc'
import { track } from '../lib/telemetry'
import { Channel } from '@tauri-apps/api/core'
import { useRef } from 'react'
import { create } from 'zustand'
import * as api from '../lib/api'
import i18n from '../i18n'
import type {
  CommandInput,
  KeptBranch,
  Account,
  AccountStatus,
  AgentEvent,
  ApiError,
  ClientKind,
  DiffCounts,
  GitStatus,
  GitTarget,
  ProjectRepo,
  PermissionDecision,
  PlanAnswer,
  ChunkAction,
  ComparedFile,
  ConflictFile,
  FileDiff,
  Side,
  Project,
  QueueItem,
  QueueWindow,
  SavedCommand,
  Session,
  SessionPatch,
  SidebarSection,
  Task,
  NewCoordinator,
  NewTeam,
  Team,
  TeamRole,
  UsageSnapshot
} from '../lib/api'
import { intoComposer } from '../features/chat/addToChat'
import { noteGoal, pursues } from '../features/chat/goals'
import { questionsOf } from '../features/chat/questions'
import { fromStored, type TimedEvent } from '../features/chat/transcript'
import { useReviewView } from '../features/review/view'
import type { Opener } from '../features/terminals/entry'
import { useFloating } from '../features/floating/store'
import { keyOfTab, noteFor, terminalsBack, type Back } from '../features/terminals/kept'
import { terminals } from '../features/terminals/registry'
import type { Address } from '../features/browser/urls'
import { limitsReached, NEAR, send, type NoteKind } from '../features/notifications/notify'
import { agentTitles } from '../features/terminals/titles'
import type { TitleStatus } from '../lib/terminal/agentTitle'
import { useSettings } from './settings'
import { useCreating } from './creating'
import { useFollowUps } from './followUps'
import { useChatPrefs } from '../lib/chat-prefs'
import { useLimits } from './limits'
import { rememberModels } from './models'
import { chatsBack, terminalEnded } from './restart'
import { announceRemoved } from './cleanup'
import { useHooks } from './hooks'
import { useAutomations } from './automations'
import { useBots } from './bots'
import { isOn, onConnected, useHosts } from './hosts'
import { useCrews } from './crews'
import type { RailPageId } from '../features/rail/pages'
import {
  close,
  DEFAULT_TABS,
  fill,
  newTab,
  parseTabs,
  type ItemKind,
  type MainKind,
  type PanelTab,
  type ProjectTabs
} from './tabs'
import { drawCreature, hasEmoji, loadEmoji, suggestedBranch } from '../features/worktree/names'
import { repoRows } from '../features/worktree/repos'
import { parseLink } from '../features/links/links'
import { heldOpen } from './closeGuard'
import { isMain, MAIN } from '../lib/windowLabel'
import {
  addQuietly,
  doIn,
  homeOf,
  showIn,
  watchedElsewhere,
  storedWithOthers,
  tell,
  windowOf
} from './windows'
import * as tabs from './layout'
import {
  allTabs,
  columns,
  layoutOf,
  EMPTY_LAYOUT,
  focusedTab,
  groupOf,
  mapTabs,
  openTab,
  sameThing,
  splitWith,
  tabKey,
  type Edge,
  type PaneContent,
  type ProjectLayout,
  type TabContent
} from './layout'
import { parseLayout, toStored } from './layoutStorage'

/** A chat's title from its first message: the first line with text. */
export const draftTitle = (text: string) =>
  (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 60)

/** What the shared draft holds for one project: another project's choices don't apply. */
export const draftParts = (draft: Draft, projectId: string) => ({
  choice: draft.worktree?.projectId === projectId ? draft.worktree : null,
  link: draft.link?.projectId === projectId ? draft.link : null,
  parent: draft.parent?.projectId === projectId ? draft.parent : null
})

/**
 * What a draft's chat and branch are called: as typed, else after the linked issue
 * ("#482 Login fails" → `nexum/482-login-fails`), else after the message.
 */
export function draftNames(choice: WorktreeChoice | null, link: DraftLink | null, text: string) {
  const first = draftTitle(text)
  const label = (link && parseLink(link.url)?.label) ?? ''
  const name = choice?.name.trim()
  return {
    title: name || link?.title || first || label,
    branch:
      choice?.branch.trim() ||
      suggestedBranch(name || [label, link?.title ?? first].filter(Boolean).join(' '))
  }
}

/** Where a message goes: an existing session, or a project's draft (creates the session). */
export type SendTarget = { sessionId: string } | { draftProjectId: string }

/** Options for the session the next message creates. */
export type Draft = {
  accountId: string | null
  model: string | null
  effort: string | null
  permissionMode: string | null
  /** Work in a new git worktree; null = the default (see `worktreeDefault`). */
  useWorktree: boolean | null
  /** Run the project's setup script in the new worktree; null = its setup policy. */
  runSetup: boolean | null
  /** What was chosen for the new worktree under "Branch from"; null = the defaults. */
  worktree: WorktreeChoice | null
  /** The issue or pull request pasted into it. */
  link: DraftLink | null
  /** "New child chat": the chat it will be nested under. */
  parent: { projectId: string; sessionId: string } | null
}

/** A draft's linked issue or pull request. */
export type DraftLink = {
  /** The draft is shared by every project, but the link belongs to this one. */
  projectId: string
  url: string
  /** From the address, gh or glab; null = not known (yet). */
  title: string | null
}

/** A new worktree's name, branch and start, as chosen in one project's draft. */
export type WorktreeChoice = {
  /** The draft is shared by every project, but these fit only this one. */
  projectId: string
  /** The chat's name; '' = the message's first line. */
  name: string
  /** The branch's name; '' = made from the chat's. */
  branch: string
  /** A full ref or a commit id; null = the project's default. */
  base: string | null
  /** In a folder of several repositories: what was changed about each, by its path. */
  repos?: Record<string, RepoChoice>
  /** No new worktree: the chat works in this one, made by another tool. */
  at?: { path: string; name: string }
  /** The SSH host it is made on, and the sign-in there; none = this computer. */
  host?: { id: string; accountId: string | null }
}

/** A repository in the draft: whether the chat gets a worktree of it, and its base. */
export type RepoChoice = { on: boolean; base: string | null }

/** One agent of a compare: its account and model (null = the CLI's default). */
export type CompareTarget = { accountId: string; model: string | null }

/** The store's data. */
export type State = {
  /** Whether the backend opened its database. */
  ready: 'loading' | 'ok' | ApiError
  /** This computer's; those on SSH hosts are apart, so limits and switching never see them. */
  accounts: Account[]
  /** The sign-ins on SSH hosts (Phase 4 §6.8.4). */
  hostAccounts: Account[]
  status: Record<string, AccountStatus | 'unknown'>
  usage: Record<string, UsageSnapshot | null>
  projects: Project[]
  /** Sessions by project id. */
  sessions: Record<string, Session[]>
  /** Sidebar sections by project id, in order. */
  sections: Record<string, SidebarSection[]>
  /** Active teams by project id. */
  teams: Record<string, Team[]>
  /** Events by session id; a key exists once the session's history is loaded. */
  events: Record<string, TimedEvent[]>
  /** The project whose panes are on screen. */
  activeProject: string | null
  /** Tab-group layouts by project id; a project without one shows one empty group. */
  layouts: Record<string, ProjectLayout>
  /** Open shells by project id (they live until closed, not across restarts). */
  terminalsByProject: Record<string, { id: string; name?: string; session?: string }[]>
  /** Quick commands by project id; those of every project are under ''. */
  commands: Record<string, SavedCommand[]>
  /** Whether each registry terminal (`terminal:`, `command:`, `cli:` key) is running. */
  running: Record<string, boolean>
  /** What the agent in each terminal is doing, by its title; a terminal without one has none. */
  titles: Record<string, TitleStatus>
  /** The chats whose worktree is being deleted. */
  deleting: Record<string, boolean>
  draft: Draft
  /** Git status per target (`targetKey`); null = not a repository. */
  git: Record<string, GitStatus | null | 'loading'>
  /** The repositories in each project's folder, when it holds several and is not one itself. */
  repos: Record<string, ProjectRepo[]>
  /** The last failed git action per target, shown in the Changes panel. */
  gitOutput: Record<string, ApiError>
  /** Lines changed in each project's own folder (by project id), and in each worktree
   * session's worktree against its base (by `targetKey`, `s:<id>`); null = not a repository. */
  counts: Record<string, DiffCounts | null>
  /** How new chats of each project start, where the user chose it. */
  projectPrefs: Record<string, ProjectPrefs>
  /** Whether the right (Changes) panel is open. */
  rightPanel: boolean
  /** The right panel's tabs by project id; a project without any shows `DEFAULT_TABS`. */
  panelTabs: Record<string, ProjectTabs>
  /** Local addresses each project's terminals printed, newest first (memory only). */
  addresses: Record<string, Address[]>
  /** A chat to scroll to one of its events (a search hit), until the chat has done it. */
  jump: { sessionId: string; index: number } | null
  /** Which screen fills the window: the work grid, the review, or a rail page (spec 4.5). */
  screen: 'work' | 'review' | RailPageId
  /** Text a session's composer starts with ("Continue here" puts its summary there). */
  prefill: Record<string, string>
  /** Files attached to that starting text, by the same id. */
  prefillFiles: Record<string, string[]>
  /** Each account's `/` commands as its CLI last reported them (memory only). */
  cliCommands: Record<string, { names: string[]; skills: string[] }>
  /** Models and modes a CLI offers (OpenCode), by account; Claude uses Nexum's own lists. */
  cliOptions: Record<string, { models: string[]; modes: string[] }>
  /** Session whose "Continue here" or "Hand off" summary is being made. */
  continuing: string | null
  /**
   * The side chat shown beside each main chat (keyed by `sideKey`): its id,
   * or null for a blank one ("New side chat"). Missing = the newest one.
   */
  sideChats: Record<string, string | null>
  /** The chats a compare sends to, while its bar is open. In memory only. */
  compare: { projectId: string; ids: string[] } | null
  /** Queued prompts on every device, soonest first. */
  queue: QueueItem[]
  /**
   * Queued sends that failed here: when, and the chat a continued send
   * already made (so a retry neither waits for nor pays another summary).
   */
  /** The Review screen: its folder, the selected file and that file's chunks. */
  review: {
    target: GitTarget
    path: string | null
    diff: FileDiff | null
    /** The selected file's conflicts, when it is conflicted (code U). */
    conflict: ConflictFile | null
    /** What it is compared with (no name: where the branch started, or with `reply` the files from
     * before the chat's last message) and what differs; else the last commit and what is staged. */
    compare?: { base: string; name: string | null; reply?: boolean; files: ComparedFile[] }
  } | null
  /** The PR opened for a session's worktree branch, by session id. */
  // shortcut: in memory only, lost on restart; upgrade by asking `gh pr view` when the card shows.
  prUrls: Record<string, string>
  /** The landing action (Open PR, Merge) running for a session's worktree, by session id. */
  landing: Record<string, 'pr' | 'merge'>
  queueRetry: Record<
    string,
    { failedAt: number; sessionId?: string; text?: string; lost?: boolean }
  >
  /** The backend's background tasks (one-shot runs, limits readings), as `tasks://changed` sent them. */
  tasks: Task[]
}

/** What the window can do. */
export type Actions = {
  load(): Promise<void>
  /** Shows `content` as a tab of its project (where it already is, else in the focused group); the project becomes the active one. */
  open(content: PaneContent, draft?: State['draft']): Promise<void>
  /** Re-reads every project's teams. */
  refreshTeams(): Promise<void>
  /** Creates a team and opens it; false when the backend refused. */
  createTeam(newTeam: NewTeam): Promise<boolean>
  /** Makes a coordinator, sends it the goal and opens its chat; false when it failed. */
  createCoordinator(coordinator: NewCoordinator): Promise<boolean>
  /** Shows a team's three agents side by side, the Planner focused. */
  openTeam(team: Team): void
  /** Sends a pending hand-over (to another agent / with edited text when given). */
  sendHandOver(id: string, to?: TeamRole, text?: string): Promise<void>
  /** Drops a pending hand-over. */
  dismissHandOver(id: string): Promise<void>
  /** Opens a session's chat at stored message `seq` (from a search hit). */
  openAt(sessionId: string, seq: number): Promise<void>
  /** Forgets the jump once the chat has scrolled. */
  clearJump(): void
  /** Loads a session's stored history once (a side chat shown in the panel, not in a pane). */
  loadHistory(id: string): Promise<void>
  /** Focuses group `id` of the active project. */
  focusGroup(id: string): void
  /** Shows tab `key` of the active project. */
  activateTab(key: string): void
  /** Turns tab `key` into `content` where it is, moving neither the focus nor the screen. */
  swapTab(projectId: string, key: string, content: TabContent): void
  /** Adds a tab right after tab `key`, without showing it. */
  openBehind(projectId: string, key: string, content: TabContent): void
  /** Adds a chat just created, with its empty history. */
  addSession(session: Session): void
  /** Forgets the text a composer starts with, as it is sent. */
  clearPrefill(id: string): void
  /** Keeps the unsent text and files of a chat (or a project's new one) while its composer is off screen. */
  keepTyped(id: string, text: string, attachments: api.AttachmentSource[]): void
  /** Closes tab `key` of the active project (a terminal or command keeps running). */
  closeTab(key: string): void
  /** Closes the other tabs of `key`'s group. */
  closeOtherTabs(key: string): void
  /** Puts `content` (a tab, or a dragged sidebar row) at position `index` of group `groupId`. */
  moveTab(content: TabContent, groupId: string, index: number): void
  /** Puts `content` in a new group on `edge` of group `groupId`. */
  splitTab(content: TabContent, groupId: string, edge: Edge): void
  /** "Close split pane": closes group `id` and its tabs. */
  closeGroup(id: string): void
  /** Sets the active project's split at `path` ('' the root, then 'a'/'b') to `ratio`. */
  setSplitRatio(path: string, ratio: number): void
  /** The focused group's next or previous tab (of the same kind only when `sameKind`). */
  cycleTab(step: 1 | -1, sameKind: boolean): void
  /** Ctrl-Tab: the focused group's previously shown tab. */
  recentTab(): void
  /**
   * Opens a shell in `target`'s folder (a chat's worktree; the project by
   * default) as a tab, or in a new group on `split.edge` of `split.group`.
   */
  openTerminal(
    projectId: string,
    target?: GitTarget,
    split?: { group: string; edge: Edge },
    /** Typed at its prompt once it shows one; the tab is named after it. */
    command?: SavedCommand
  ): Promise<void>
  closeTerminal(id: string): Promise<void>
  /** Saves a new quick command, or changes command `id`. */
  saveCommand(input: CommandInput, id?: string): Promise<boolean>
  removeCommand(id: string): Promise<void>
  /**
   * Runs a quick command in the active project. A project's command line starts (unless it runs)
   * and shows in its own tab; one of every project, or one not to press Enter after, is typed in
   * a new terminal tab; a prompt goes to its agent in a new chat.
   */
  runCommand(id: string): Promise<void>
  stopCommand(id: string): Promise<void>
  /** Opens the session in the CLI view (the real CLI in a terminal); `prompt` is what it starts with. */
  openCli(sessionId: string, prompt?: string): Promise<void>
  /** Ends the CLI view and goes back to the chat. */
  closeCli(sessionId: string): Promise<void>
  /** Sends a message (creating the session from the draft first). False when it failed. */
  send(target: SendTarget, text: string, attachments?: api.AttachmentSource[]): Promise<boolean>
  /** Sends waiting follow-ups as one message (stores/followUps). False when it failed. */
  sendFollowUps(sessionId: string, ids: string[]): Promise<boolean>
  /** Answers a permission request, or with `answers` a question (one list per question). */
  answer(
    sessionId: string,
    requestId: string,
    decision: PermissionDecision,
    answers?: string[][]
  ): Promise<void>
  /** Answers the agent's plan. */
  answerPlan(sessionId: string, requestId: string, answer: PlanAnswer): Promise<void>
  stop(sessionId: string): Promise<void>
  /** Changes a session's options, or the draft's when `sessionId` is null. */
  setOptions(sessionId: string | null, p: Partial<Draft>): Promise<void>
  addProject(): Promise<void>
  /** Shows a project that was just added, in a new chat. */
  projectAdded(project: Project): Promise<void>
  /** Forgets a project and its chats on every device (the folder stays). */
  removeProject(projectId: string): Promise<void>
  /** Calls a project something else on every device. */
  renameProject(projectId: string, name: string): Promise<void>
  /** Changes how a project's new chats start. */
  setProjectPrefs(projectId: string, change: ProjectPrefs): void
  /** Moves a project to `index` in the sidebar (a drag) and saves the order; a failure puts it back. */
  moveProject(projectId: string, index: number): Promise<void>
  /** Picks this device's folder for a synced project that has none. */
  chooseFolder(projectId: string): Promise<void>
  /** Continues a session from another device in a new session on `accountId`. */
  continueHere(sessionId: string, accountId: string): Promise<void>
  /** Hands a session to another account (any CLI): opens the new chat with its summary. */
  /** Hands a chat to another account; `model`, when given, is set on the new chat. */
  handOff(sessionId: string, accountId: string, model?: string | null): Promise<void>
  /** Goes on with another agent in the same chat, which reads its text first. */
  switchClient(sessionId: string, accountId: string, model: string | null): Promise<void>
  /** "/clear": the agent forgets the chat; its messages stay. */
  clearChat(sessionId: string): Promise<void>
  /** Moves a chat to another project, and keeps it on screen if it was. */
  moveChat(sessionId: string, projectId: string): Promise<void>
  /** Reads the projects and their chats again, after an import. */
  reloadProjects(): Promise<void>
  /** Opens a new chat without a project. */
  newLooseChat(): Promise<void>
  /** Opens two new chats side by side, one per account, and sends `text` to both. */
  startCompare(projectId: string, targets: CompareTarget[], text: string): Promise<boolean>
  /** Sends `text` to every compared chat. */
  sendAll(text: string): Promise<void>
  /** Stops every compared chat. */
  stopAll(): Promise<void>
  /** Closes the compare bar; the chats stay as ordinary chats. */
  closeCompare(): void
  /** Ends the comparison with chat `id`: the other one stops, leaves the panes and is archived. */
  keepCompared(id: string): Promise<void>
  /** Adds a Claude account; null when it failed. */
  addAccount(
    client: ClientKind,
    name: string,
    color: string,
    useDefaultLogin: boolean
  ): Promise<Account | null>
  updateAccount(id: string, name: string, color: string, icon: string | null): Promise<void>
  removeAccount(id: string): Promise<void>
  refreshAccount(id: string): Promise<void>
  /** Re-reads a chat's project's chats, e.g. after its account changed. */
  refreshSession(id: string): Promise<void>
  refreshGit(target: GitTarget): Promise<void>
  /** Refreshes one project's counts, or every project's. */
  refreshCounts(projectId?: string): Promise<void>
  /** Runs a git operation, then refreshes the target; false when git refused (text in `gitOutput`). */
  gitRun(target: GitTarget, run: () => Promise<unknown>): Promise<boolean>
  initGit(projectId: string): Promise<void>
  /** A commit message from the session's CLI; null when it failed. */
  writeMessage(sessionId: string, repo?: string): Promise<string | null>
  /** Has a chat's title written by its CLI; `quiet` says nothing when that fails. */
  writeTitle(sessionId: string, quiet?: boolean): Promise<void>
  /** `skipScript`: without the project's archive script, after it failed. */
  deleteWorktree(sessionId: string, skipScript?: boolean): Promise<void>
  /**
   * Cleanup: removes a chat's worktree and archives its chats; `changes`: uncommitted work may
   * go. The branches kept, or null when it failed.
   */
  cleanWorktree(sessionId: string, changes: boolean): Promise<KeptBranch[] | null>
  toggleRightPanel(): void
  /** Opens a menu item: in the active tab when it is a menu, else in a new tab. */
  openPanelItem(kind: ItemKind): void
  /** An activity-bar click: shows an open tab of that kind, else opens one. */
  showPanelItem(kind: ItemKind): void
  selectPanelTab(id: string): void
  /** Closes a tab of the active project (and a Terminal tab's shells). */
  closePanelTab(id: string): void
  /** Moves a tab of the active project to `index` (a drag in the tab strip). */
  movePanelTab(id: string, index: number): void
  /**
   * A menu item's shortcut: switches to an open tab of that kind, else opens
   * one; closes the panel when that kind's tab is already shown (except Side
   * chat, whose second press moves focus instead; see `SideChatTab`).
   */
  panelShortcut(kind: ItemKind): void
  /** Kills a terminal (shell or saved command) by its registry key. */
  killTerminal(key: string): Promise<void>
  /** Stops a running one-shot (Background tasks' Stop). */
  stopTask(id: string): Promise<void>
  /** Removes a finished task's row. */
  dismissTask(id: string): Promise<void>
  /** Sends from the side composer of main chat `key` (`sideKey`), creating the
   * side chat with `options` on the first message. False when it failed. */
  sendSide(
    key: string,
    options: Omit<Draft, 'useWorktree' | 'runSetup' | 'worktree' | 'link' | 'parent'> & {
      accountId: string
    },
    text: string,
    attachments?: api.AttachmentSource[]
  ): Promise<boolean>
  /** "New side chat": main chat `key` shows a blank side chat (the old one stays in history). */
  newSideChat(key: string): void
  /** "Ask about this chat": a summary of main chat `sessionId` by `accountId`'s CLI; sends nothing. */
  sideContext(sessionId: string, accountId: string): Promise<string | undefined>
  /** "Open as chat": the side chat becomes an ordinary chat, shown in a free pane (else the focused one). */
  openAsChat(sessionId: string): Promise<void>
  /** A chat-menu change (rename, pin, unread, archive, section, nest, keep awake). */
  updateSession(sessionId: string, patch: SessionPatch): Promise<void>
  /** Brings back the chats whose snooze ended by `now`: unread, with one notification each. */
  wakeDue(now: number): Promise<void>
  /** Deletes a chat and its messages; `removeWorktree` also removes its own worktree. */
  deleteSession(sessionId: string, removeWorktree: boolean): Promise<KeptBranch[]>
  /** Deletes several chats, one after the other. */
  deleteSessions(ids: string[], removeWorktrees: boolean): Promise<void>
  /** Ends the chats' agents; each chat's next message resumes it. */
  sleep(ids: string[]): Promise<void>
  /** Opens a draft whose chat will be nested under this one, its worktree starting at its branch. */
  newChildChat(sessionId: string): Promise<void>
  /** Opens a draft whose chat will work in a worktree another tool made. */
  newChatAt(projectId: string, at: { path: string; name: string }): Promise<void>
  /** Makes the draft a plain one again. */
  detachDraft(): void
  /** "Fork": opens a new chat that starts with this one's conversation. */
  /** Opens a copy of a chat, up to just before the sent message `before`, if given. */
  forkSession(sessionId: string, before?: api.SentAt): Promise<void>
  /** `/btw`: asks in a new side chat that knows the chat so far. False when it failed. */
  askSide(sessionId: string, text: string, attachments: api.AttachmentSource[]): Promise<boolean>
  /** "Continue in terminal" / "in chat": a new tab with a copy of the conversation, shown as `view`. */
  continueIn(sessionId: string, view: 'chat' | 'cli'): Promise<void>
  /** Stops the agent in a session's terminal and starts it again on the same conversation. */
  restartAgent(sessionId: string, prompt?: string): Promise<void>
  createSection(projectId: string, name: string): Promise<SidebarSection | undefined>
  renameSection(projectId: string, id: string, name: string): Promise<void>
  /** Deletes a section; its chats go back to the project. */
  deleteSection(projectId: string, id: string): Promise<void>
  /** Goes on with a chat from another window, whose messages so far are `events`. */
  goOnWith(sessionId: string, events: TimedEvent[]): void
  /**
   * Opens a browser tab of the focused worktree, on `url` (else the newest address its terminals
   * printed); `from` is the browser tab whose page asked, beside which it opens.
   */
  openBrowser(url?: string, from?: string, beside?: GitTarget | null): void
  /** What a browser tab's page reported (its address, its title) or the user picked. */
  setBrowserPage(
    projectId: string,
    tabId: string,
    page: { url?: string; title?: string | null; profile?: string }
  ): void
  /** Shows `path` of `target` as a tab of the active project, beside the chat, never instead of it. */
  openPreview(
    target: GitTarget,
    path: string,
    /** As a Markdown preview, showing its changes instead of its text, or in a new group beside. */
    how?: { markdown?: boolean; changes?: boolean; side?: boolean }
  ): void
  /** Turns the tabs of a file, or of a folder's files, to its new path; null closes them. */
  moveFiles(target: GitTarget, from: string, to: string | null): void
  /** Shows a folder's Git graph, in its tab when it has one. */
  openGraph(target: GitTarget): void
  /** Shows a pull request, in its tab when it has one. */
  showPr(target: GitTarget, number: number): void
  /** Opens the right panel on its Changes tab ("Open diff"). */
  showChanges(): void
  /** Shows the work grid or the plugin marketplace. */
  setScreen(screen: State['screen']): void
  /** The user is back at the chat on screen: it is read. */
  readShown(): void
  refreshQueue(): Promise<void>
  /** Queues `text` in a session until `runAfter`. False when it failed. */
  queuePrompt(
    sessionId: string,
    text: string,
    window: QueueWindow,
    runAfter: number
  ): Promise<boolean>
  cancelQueued(id: string): Promise<void>
  /**
   * Claims and sends a queued prompt now. A chat from another device goes on
   * in a new chat here, as "Continue here" does, with the summary first.
   * After a failure the runner waits `RETRY_MS`; `now` ("Send now") doesn't.
   */
  sendQueued(item: QueueItem, now?: boolean): Promise<void>
  /** Opens the Review screen for `target`, on `path` or its first changed file. */
  openReview(target: GitTarget, path?: string): Promise<void>
  /** Compares the review with something else; null goes back to the uncommitted changes. */
  compareReview(to: { full: string; name: string } | 'start' | 'reply' | null): Promise<void>
  selectReviewFile(path: string): Promise<void>
  closeReview(): void
  /** Keeps, unkeeps or undoes one chunk of the reviewed file. */
  reviewChunk(patch: string, action: ChunkAction): Promise<void>
  /** Keeps or undoes the whole reviewed file. */
  reviewWholeFile(undo: boolean): Promise<void>
  /** Reads the open file again, for what an agent or an editor changed meanwhile. */
  reloadReview(): Promise<void>
  /** Merges a session's worktree into its project folder; opens Review on conflicts.
   * Does nothing while another landing action runs for the session. */
  mergeWorktree(sessionId: string): Promise<void>
  /** Pushes a session's worktree branch and opens a PR with gh; does nothing while
   * another landing action runs for the session. */
  openPr(sessionId: string): Promise<void>
  /** Resolves conflict `index` of the reviewed file (null: the whole file). */
  resolveConflict(index: number | null, side: Side): Promise<void>
  /** Brings the reviewed file's conflicts back. */
  restartConflicts(): Promise<void>
  /** Marks the reviewed conflicted file resolved as it is now. */
  markResolved(): Promise<void>
  /** Commits (abort false) or aborts the target's merge, then leaves Review. */
  endMerge(target: GitTarget, abort: boolean): Promise<void>
}

/** Where the right panel's open/closed choice is kept; none = it opens when a file changes. */
const RIGHT_PANEL_KEY = 'nexum.rightPanel'
/** Where the right panel's tabs are kept (by project id). */
const TABS_KEY = 'nexum.panelTabs'

/** The state before `load`, also used by tests to reset the store. */
export const initialState: State = {
  ready: 'loading',
  accounts: [],
  hostAccounts: [],
  status: {},
  usage: {},
  projects: [],
  sessions: {},
  sections: {},
  teams: {},
  events: {},
  activeProject: null,
  layouts: {},
  terminalsByProject: {},
  commands: {},
  running: {},
  titles: {},
  deleting: {},
  draft: {
    accountId: null,
    model: null,
    effort: null,
    permissionMode: null,
    useWorktree: null,
    runSetup: null,
    worktree: null,
    link: null,
    parent: null
  },
  git: {},
  repos: {},
  gitOutput: {},
  counts: {},
  projectPrefs: savedProjectPrefs(),
  // Closed at first in an extra window, which is small and leaves the main one's choice alone.
  rightPanel: isMain && localStorage.getItem(RIGHT_PANEL_KEY) === 'true',
  panelTabs: parseTabs(localStorage.getItem(TABS_KEY)),
  addresses: {},
  jump: null,
  screen: 'work',
  prefill: {},
  prefillFiles: {},
  cliCommands: {},
  cliOptions: {},
  continuing: null,
  sideChats: {},
  compare: null,
  queue: [],
  queueRetry: {},
  tasks: [],
  review: null,
  prUrls: {},
  landing: {}
}

/** How long the runner waits before retrying a queued send that failed. */
const RETRY_MS = 5 * 60_000
/** Extra wait after a reset, so a send doesn't race the provider's own reset or clock skew. */
const RESET_MARGIN_MS = 60_000

/** Whether the compare bar shows: a compare is open and all its chats are
 * in the active project's panes. Its chats then send from the bar. */
export function compareOpen(state: State): boolean {
  const c = state.compare
  if (!c || c.projectId !== state.activeProject) {
    return false
  }
  const open = allTabs(activeLayout(state))
  return c.ids.every((id) => open.some((p) => p.kind === 'session' && p.id === id))
}

/** The key a git target's state is stored under. */
export function targetKey(target: GitTarget): string {
  const key = 'sessionId' in target ? `s:${target.sessionId}` : `p:${target.projectId}`
  return target.repo ? `${key}:${target.repo}` : key
}

/**
 * The address a browser tab shows: its own, else the newest its worktree's terminals printed
 * (its chat's, or the main folder's), else the newest of the project's.
 */
export function shownAddress(
  state: State,
  projectId: string,
  url: string | null,
  target?: GitTarget
): string | null {
  const found = state.addresses[projectId] ?? []
  const session = target && 'sessionId' in target ? target.sessionId : undefined
  return url ?? (found.find((a) => a.session === session) ?? found[0])?.url ?? null
}

/** A project's right panel tabs. */
export function tabsOf(state: State, projectId: string | null): ProjectTabs {
  return (projectId && state.panelTabs[projectId]) || DEFAULT_TABS
}

/** The right panel's shown tab, for the active project. */
export function activeTab(state: State): PanelTab {
  const p = tabsOf(state, state.activeProject)
  return p.tabs.find((t) => t.id === p.active) ?? p.tabs[0]
}

/** The repositories in a target's folder, when it holds several: a task folder's, or the project's. */
export function repoNames(state: State, target: GitTarget): string[] {
  if (target.repo) {
    return []
  }
  const session = 'sessionId' in target ? findSession(state, target.sessionId) : undefined
  if (session?.worktreePath) {
    return session.repos
  }
  const projectId = 'projectId' in target ? target.projectId : session?.projectId
  return (projectId && state.repos[projectId]?.map((r) => r.name)) || []
}

/** What the right panel shows: the focused session, else the active project. */
export function panelTarget(state: State): GitTarget | null {
  const c = focusedContent(state)
  if (c?.kind === 'session' && findSession(state, c.id)) {
    return { sessionId: c.id }
  }
  if (c?.kind === 'draft') {
    return { projectId: c.projectId }
  }
  // A file's own folder: a worktree chat's file must not turn the panel to the main folder.
  if (c?.kind === 'preview' || (c?.kind === 'browser' && c.target)) {
    return c.target ?? null
  }
  return state.activeProject ? { projectId: state.activeProject } : null
}

/**
 * Whose side chat the Side chat tab shows: the focused chat's id, else (a
 * draft, a terminal, an empty pane) `p:<project>`; null without a project.
 */
export function sideKey(state: State): string | null {
  const c = focusedContent(state)
  if (c?.kind === 'session' && findSession(state, c.id)) {
    return c.id
  }
  return state.activeProject ? `p:${state.activeProject}` : null
}

/** `read` with what this window added or took away since the read began (it had `had`, it has `has`). */
function withChanges<T extends { id: string }>(read: T[], had: T[], has: T[]): T[] {
  const [before, now, got] = [had, has, read].map((l) => new Set(l.map((x) => x.id)))
  return [
    ...read.filter((x) => now.has(x.id) || !before.has(x.id)),
    ...has.filter((x) => !before.has(x.id) && !got.has(x.id))
  ]
}

/** A tab once the chats and commands in `gone` are: null closes it. A chat's page is the project's then. */
function withoutGone(c: TabContent, projectId: string, gone: Set<string>): TabContent | null {
  if ('target' in c && c.target && 'sessionId' in c.target && gone.has(c.target.sessionId)) {
    return c.kind === 'browser' ? { ...c, target: { projectId } } : null
  }
  return 'id' in c && gone.has(c.id) ? null : c
}

/** A chat's sent messages, in order. */
export function sentMessages(events: TimedEvent[] | undefined): api.SentAt[] {
  return (events ?? [])
    .flatMap(({ event }) => (event.type === 'user_message' ? [event.text] : []))
    .map((text, index) => [index, text])
}

/** The side chat shown for `key`: the one picked, else the main chat's newest; null = blank. */
export function shownSideChat(state: State, key: string): Session | null {
  const picked = state.sideChats[key]
  if (picked !== undefined) {
    return (picked && findSession(state, picked)) || null
  }
  const main = findSession(state, key)
  const list = main ? (state.sessions[main.projectId] ?? []) : []
  return list.findLast((x) => x.parentSessionId === key) ?? null
}

/** Whether a session has a live CLI: chatting (running or idle) or in the CLI view. */
export function isBusy(state: State, session: Session): boolean {
  return (
    session.status === 'running' ||
    session.status === 'idle' ||
    !!state.running[`cli:${session.id}`]
  )
}

/** Whether a session's agent is in the middle of something: a turn, or its terminal. */
export const isWorking = (state: State, session: Session): boolean =>
  session.status === 'running' || !!state.running[`cli:${session.id}`]

/** Whether some session of the project (other than `except`) has a live CLI. */
export function anotherActive(state: State, projectId: string, except?: string): boolean {
  return (state.sessions[projectId] ?? []).some((s) => s.id !== except && isBusy(state, s))
}

/** Whether the project is a repository with a commit to branch a worktree from. */
export function canWorktree(state: State, projectId: string): boolean {
  const st = state.git[`p:${projectId}`]
  return (typeof st === 'object' && !!st?.hasCommits) || holdsRepos(state, projectId)
}

/** Whether the project's folder holds repositories a chat can get worktrees of. */
function holdsRepos(state: State, projectId: string): boolean {
  return !!state.repos[projectId]?.some((r) => r.hasCommits)
}

/** Whether the project is known to have no worktree to give (no repository, or no commit yet). */
export function noRepo(state: State, projectId: string): boolean {
  const st = state.git[`p:${projectId}`]
  const none = st === null || (typeof st === 'object' && !st.hasCommits)
  return none && !holdsRepos(state, projectId)
}

/** Whether a new session gets a worktree when nobody says: as the project's settings ask, else
 * when another one is active; never when the project can't have worktrees. */
export function worktreeDefault(state: State, projectId: string): boolean {
  const chosen = state.projectPrefs[projectId]?.chats
  return (
    (chosen ? chosen === 'copy' : anotherActive(state, projectId)) && canWorktree(state, projectId)
  )
}

/** Whether the draft for `projectId` will get a worktree of its own. */
export function draftWorktree(state: State, projectId: string): boolean {
  return (
    !draftParts(state.draft, projectId).choice?.at &&
    canWorktree(state, projectId) &&
    (state.draft.useWorktree ?? worktreeDefault(state, projectId))
  )
}

/** The SSH host the draft for `projectId` will work on, if not this computer. */
export function draftHost(state: State, projectId: string): WorktreeChoice['host'] {
  return draftWorktree(state, projectId)
    ? draftParts(state.draft, projectId).choice?.host
    : undefined
}

/** An account of this computer or of an SSH host. */
export function accountOf(
  state: Pick<State, 'accounts' | 'hostAccounts'>,
  id: string | null | undefined
): Account | undefined {
  const own = (a: Account) => a.id === id
  return state.accounts.find(own) ?? state.hostAccounts.find(own)
}

/**
 * The account a new chat of the project starts with: the one picked, else the project's usual
 * one, else the last one used in the project, else the only one or the last one used anywhere. Undefined when nothing says which.
 */
export function draftAccount(
  state: Pick<State, 'accounts' | 'hostAccounts' | 'sessions' | 'draft' | 'projectPrefs'>,
  projectId: string
): Account | undefined {
  /** The account of the newest chat made on this computer. */
  const last = (chats: Session[] = []) => {
    const at = (s: Session) => s.lastActivityAt ?? s.createdAt
    const newest = chats
      .filter((s) => !s.originDevice && state.accounts.some((a) => a.id === s.accountId))
      .reduce<Session | null>((a, b) => (a && at(a) >= at(b) ? a : b), null)
    return state.accounts.find((a) => a.id === newest?.accountId)
  }
  return (
    accountOf(state, state.draft.accountId) ??
    state.accounts.find((a) => a.id === state.projectPrefs[projectId]?.account) ??
    last(state.sessions[projectId]) ??
    (state.accounts.length === 1 ? state.accounts[0] : last(Object.values(state.sessions).flat()))
  )
}

/** Whether the main area shows a new chat: its tab, or the start screen of a project with nothing open. */
export function onNewChat(state: State): boolean {
  const c = focusedContent(state)
  return c
    ? c.kind === 'draft'
    : !!state.activeProject && Object.keys(activeLayout(state).groups).length <= 1
}

/** The accounts a chat of `id` can go on with: those of the same computer. */
export function accountsBeside(
  state: Pick<State, 'accounts' | 'hostAccounts'>,
  id: string | null | undefined
): Account[] {
  const host = hostOf(accountOf(state, id)?.configDir)
  return host ? state.hostAccounts.filter((a) => hostOf(a.configDir) === host) : state.accounts
}

/** What a quick command is called: its name, else its command. */
export const commandName = (c: SavedCommand) => c.label || c.command

/** Whether a command runs by itself in its project's folder (the sidebar and the Browser list these). */
export const runsAlone = (c: SavedCommand) => !!c.projectId && !c.agent && c.appendEnter

/** The folder a target's paths are relative to: the chat's worktree, else its project's. */
export function folderOf(state: State, target: GitTarget): string | null {
  const session = 'sessionId' in target ? findSession(state, target.sessionId) : undefined
  const projectId = 'projectId' in target ? target.projectId : session?.projectId
  if (session?.worktreePath || hostOfTarget(state, target)) {
    // Without its worktree, a chat on a host is in a folder there that only the backend knows.
    return session?.worktreePath ?? null
  }
  const project = state.projects.find((p) => p.id === projectId)
  // Without a project each chat has a folder of its own; a side chat is in its chat's.
  return project?.scratch && session
    ? `${project.path}/${session.parentSessionId ?? session.id}`
    : (project?.path ?? null)
}

/** Whether two targets show the same folder: chats without a worktree share the project's. */
export function sameFolder(state: State, a: GitTarget, b: GitTarget): boolean {
  const root = folderOf(state, a)
  return root ? folderOf(state, b) === root : targetKey(a) === targetKey(b)
}

/** The host a target's files are on; null on this computer. A chat stays where its account is. */
export function hostOfTarget(state: State, target: GitTarget): string | null {
  const session = 'sessionId' in target ? findSession(state, target.sessionId) : undefined
  return hostOf(session?.worktreePath) ?? hostOf(accountOf(state, session?.accountId)?.configDir)
}

/** A session found in any project. */
export function findSession(state: State, id: string): Session | undefined {
  for (const list of Object.values(state.sessions)) {
    const s = list.find((x) => x.id === id)
    if (s) {
      return s
    }
  }
}

/** The active project's layout. */
export function activeLayout(state: State): ProjectLayout {
  return (state.activeProject && state.layouts[state.activeProject]) || EMPTY_LAYOUT
}

/** What the active project's focused group shows. */
export function focusedContent(state: State): PaneContent {
  return focusedTab(activeLayout(state))
}

/** The project a pane's content belongs to, if it still exists. */
function projectOf(state: State, c: PaneContent): string | undefined {
  if (!c) {
    return undefined
  }
  if (c.kind === 'draft') {
    return c.projectId
  }
  if (c.kind === 'creating') {
    return useCreating.getState().list[c.id]?.request.projectId
  }
  if (c.kind === 'session' || c.kind === 'setup') {
    return findSession(state, c.id)?.projectId
  }
  if (c.kind === 'browser' || c.kind === 'preview' || c.kind === 'graph' || c.kind === 'pr') {
    return state.activeProject ?? undefined
  }
  const lists: Record<string, { id: string }[]> =
    c.kind === 'terminal' ? state.terminalsByProject : state.commands
  return Object.entries(lists).find(([, list]) => list.some((x) => x.id === c.id))?.[0]
}

/** Sends a notification and goes on: a sound may have to be read first. */
const notify = (kind: NoteKind, title: string, body: string, about?: Session, tab?: TabContent) => {
  const target = tab ?? (about && ({ kind: 'session', id: about.id, view: 'chat' } as const))
  const viewing = !!target && onScreen(useApp.getState(), tabKey(target))
  void send(kind, title, body, about, target, viewing)
}

/** Whether the tab `key` is on screen in a window with the keyboard, in any of its panes. */
const onScreen = (s: State, key: string): boolean =>
  (document.hasFocus() &&
    s.screen === 'work' &&
    !useSettings.getState().open &&
    Object.values(s.layouts[s.activeProject ?? '']?.groups ?? {}).some((g) => g.active === key)) ||
  watchedElsewhere(key)

/** The chat a terminal was opened from. */
function terminalChat(s: State, id: string): Session | undefined {
  const chat = Object.values(s.terminalsByProject)
    .flat()
    .find((t) => t.id === id)?.session
  return chat ? findSession(s, chat) : undefined
}

/**
 * Whether the user has this chat in front of them: on screen in a window with the keyboard, with
 * nothing over it.
 */
function viewed(s: State, sessionId: string): boolean {
  const shown = focusedContent(s)
  return (
    (document.hasFocus() &&
      s.screen === 'work' &&
      !useSettings.getState().open &&
      shown?.kind === 'session' &&
      shown.id === sessionId) ||
    watchedElsewhere(`session:${sessionId}`)
  )
}

/** The app store. */
export const useApp = create<State & Actions>()((set, get) => {
  /** Targets whose `gitOutput` came from reading the status (a later read clears it). */
  const statusErrors = new Set<string>()
  /** Sessions whose history is being fetched, so a second select does not load it twice. */
  const loading = new Set<string>()

  /** Runs an action; a rejection shows as an error toast instead of throwing. */
  async function attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run()
    } catch (e) {
      // A run the user stopped from Background tasks is no error to report.
      if ((e as ApiError).code !== 'task.stopped') {
        toastError(e as ApiError)
      }
      return undefined
    }
  }

  /** Runs a worktree deletion; while the archive script runs, a toast says so. */
  async function archived<T>(
    projectId: string | undefined,
    archive: api.ArchiveChoice,
    run: () => Promise<T>
  ): Promise<T> {
    if (!archive.runArchive) {
      return run()
    }
    const project = get().projects.find((p) => p.id === projectId)?.name ?? ''
    const id = toast.loading(i18n.t('hooks.archiveRunning', { project }))
    try {
      return await run()
    } finally {
      toast.dismiss(id)
    }
  }

  /** How many chats this window has added; a list read before the last one is out of date. */
  let added = 0

  /** Re-reads a project's sessions (status, cli id, options). */
  async function refreshSessions(projectId: string, heard = false): Promise<void> {
    const before = added
    const list = await attempt(() => api.sessionsList(projectId))
    if (list && added !== before) {
      // Read before a chat that has been added since: it would drop that chat.
      return refreshSessions(projectId, heard)
    }
    if (!list) {
      return
    }
    const changed = JSON.stringify(list) !== JSON.stringify(get().sessions[projectId])
    set((s) => ({ sessions: { ...s.sessions, [projectId]: list } }))
    // `heard`: another window (or the backend) said so, and everyone has been told.
    if (changed && !heard) {
      tell('sessions://changed', projectId)
    }
    if (!isMain) {
      closeGone(projectId, list)
    }
  }

  /** An extra window's tabs of chats deleted elsewhere close, and their terminals end. */
  function closeGone(projectId: string, list: Session[]) {
    for (const tab of allTabs(get().layouts[projectId] ?? EMPTY_LAYOUT)) {
      if (tab.kind === 'session' && !list.some((x) => x.id === tab.id)) {
        clearEverywhere(tab)
        void terminals.kill(`cli:${tab.id}`)
      }
    }
  }

  /** Re-reads a project's sidebar sections. */
  async function refreshSections(projectId: string) {
    const list = await attempt(() => api.sectionsList(projectId))
    if (list) {
      set((s) => ({ sections: { ...s.sections, [projectId]: list } }))
    }
  }

  /** Loads a session's stored history once. */
  async function loadHistory(id: string) {
    if (id in get().events || loading.has(id)) {
      return
    }
    loading.add(id)
    const history = await attempt(() => api.sessionsMessages(id)).finally(() => loading.delete(id))
    if (!history) {
      return
    }
    // Keep any live event that arrived while the history was loading.
    set((s) => ({
      events: { ...s.events, [id]: [...fromStored(history), ...(s.events[id] ?? [])] }
    }))
    // So `/` works after a restart, before the account runs again (a live list wins).
    const started = history.findLast((m) => m.event.type === 'session_started')?.event
    if (started) {
      rememberCommands(id, started, true)
    }
  }

  /** Reads a loaded chat's history again: more was stored than was heard. */
  async function reread(id: string) {
    if (!(id in get().events)) {
      return
    }
    // When it can't be read, the next time it is opened reads it.
    const all = await api.sessionsMessages(id).catch(() => null)
    if (all) {
      set((s) => ({ events: { ...s.events, [id]: fromStored(all) } }))
    }
  }

  /** Reads an open chat of another computer again, whose new messages a sync brings. */
  async function readSynced(id: string) {
    const before = get().events[id]
    const all = await api.sessionsMessages(id).catch(() => null)
    const last = all?.at(-1)?.createdAt
    // Nothing new isn't drawn again, and what came in live meanwhile is not replaced.
    if (
      all &&
      get().events[id] === before &&
      (all.length !== before.length || last !== before.at(-1)?.at)
    ) {
      set((s) => ({ events: { ...s.events, [id]: fromStored(all) } }))
    }
  }

  /** The chat's terminal has ended: takes in what was said there. */
  async function backFromCli(id: string) {
    await attempt(() => api.sessionsCloseCli(id))
    await reread(id)
  }

  /** Keeps the account's `/` commands from a start-up event; `ifMissing` keeps a newer list. */
  function rememberCommands(sessionId: string, event: AgentEvent, ifMissing = false) {
    if (event.type !== 'session_started') {
      return
    }
    const session = findSession(get(), sessionId)
    const accountId = session?.accountId
    if (!accountId) {
      return
    }
    // Claude and OpenCode always have commands; another CLI's empty list means it has none.
    const always = session.client === 'claude' || session.client === 'open_code'
    if (
      event.commands &&
      (always || event.commands.length > 0) &&
      !(ifMissing && get().cliCommands[accountId])
    ) {
      const list = { names: event.commands, skills: event.skills ?? [] }
      set((s) => ({ cliCommands: { ...s.cliCommands, [accountId]: list } }))
    }
    if (
      (event.models?.length || event.modes?.length) &&
      !(ifMissing && get().cliOptions[accountId])
    ) {
      const offered = { models: event.models ?? [], modes: event.modes ?? [] }
      set((s) => ({ cliOptions: { ...s.cliOptions, [accountId]: offered } }))
      // Codex is asked for its list, which tells newer from older ones.
      if (offered.models.length > 0 && session.client !== 'codex') {
        rememberModels(accountId, offered.models)
      }
    }
  }

  /** Replaces a project's layout and saves it (one small row, so no debounce). */
  function setLayout(projectId: string, change: (l: ProjectLayout) => ProjectLayout) {
    const before = get().layouts[projectId] ?? EMPTY_LAYOUT
    const next = change(before)
    set((s) => ({ layouts: { ...s.layouts, [projectId]: next } }))
    // The main window saves for all of them (`storedWithOthers`).
    if (isMain && JSON.stringify(toStored(next)) !== JSON.stringify(toStored(before))) {
      void attempt(() => api.layoutsSave(storedWithOthers(projectId, next)))
    }
  }

  /**
   * Replaces a project's right panel tabs (the active project's by default),
   * saves them, and opens the panel unless `open` is false.
   */
  function editTabs(
    change: (p: ProjectTabs) => ProjectTabs,
    projectId = get().activeProject,
    open = true
  ) {
    if (!projectId) {
      return
    }
    const panelTabs = { ...get().panelTabs, [projectId]: change(tabsOf(get(), projectId)) }
    if (isMain) {
      localStorage.setItem(TABS_KEY, JSON.stringify(panelTabs))
    }
    if (open && isMain) {
      localStorage.setItem(RIGHT_PANEL_KEY, 'true')
    }
    set(open ? { panelTabs, rightPanel: true } : { panelTabs })
  }

  /** Switches to the active project's first tab of `kind`, or opens one. */
  function showKind(kind: ItemKind) {
    if (kind === 'browser' || kind === 'terminal') {
      return showMain(kind)
    }
    const open = tabsOf(get(), get().activeProject).tabs.find((t) => t.kind === kind)
    editTabs((p) => (open ? { ...p, active: open.id } : fill(p, newTab(kind))))
  }

  /** Applies `change` to every tab of every project (null closes it), saving the layouts it alters. */
  function mapPanes(change: (c: TabContent) => TabContent | null) {
    for (const [projectId, l] of Object.entries(get().layouts)) {
      if (allTabs(l).some((c) => change(c) !== c)) {
        setLayout(projectId, (x) => mapTabs(x, change))
      }
    }
  }

  /** Sets which view the tabs showing a session use. */
  function setView(sessionId: string, view: 'chat' | 'cli') {
    mapPanes((p) =>
      p.kind === 'session' && p.id === sessionId && p.view !== view ? { ...p, view } : p
    )
  }

  /** Closes every tab that shows `content`. */
  function clearEverywhere(content: PaneContent) {
    mapPanes((p) => (sameThing(p, content) ? null : p))
  }

  /** Runs `change` on the active project's layout. */
  function editActive(change: (l: ProjectLayout) => ProjectLayout) {
    const id = get().activeProject
    if (id) {
      setLayout(id, change)
    }
  }

  /** A main-area tool (Browser, Terminal): shows an open tab of that kind, else opens one. */
  function showMain(kind: MainKind) {
    const open = allTabs(activeLayout(get())).find((t) => t.kind === kind)
    if (open) {
      return editActive((l) => tabs.activateTab(l, tabKey(open)))
    }
    if (kind === 'browser') {
      return get().openBrowser()
    }
    const s = get()
    if (s.activeProject) {
      void s.openTerminal(s.activeProject, panelTarget(s) ?? undefined)
    }
  }

  /** A session whose CLI view is still running always shows in it: its chat cannot send. */
  function liveView<C extends PaneContent>(content: C): C {
    if (content?.kind !== 'session' || !terminals.isRunning(`cli:${content.id}`)) {
      return content
    }
    return { ...content, view: 'cli' }
  }

  /** Wraps an opener so a failure to start also shows an error toast. */
  function reported(open: Opener): Opener {
    return (c, r, ch) =>
      open(c, r, ch).catch((e: ApiError) => {
        toastError(e)
        throw e
      })
  }

  // Terminal starts and exits from the registry. A CLI view whose CLI ended
  // (the user quit it, or it crashed) hands its pane back to the chat.
  terminals.subscribe((key, isRunning, code) => {
    set((s) => ({ running: { ...s.running, [key]: isRunning } }))
    // `code` is set only when the program ended by itself (not killed by Nexum).
    if (!isRunning && code !== undefined) {
      terminalFinished(key, code)
    }
    if (isRunning || !key.startsWith('cli:')) {
      return
    }
    const sessionId = key.slice(4)
    terminalEnded(sessionId, code)
    setView(sessionId, 'chat')
    // When the app closed it, `closeCli` goes on.
    if (code !== undefined) {
      void backFromCli(sessionId)
    }
    const session = findSession(get(), sessionId)
    if (session) {
      void refreshSessions(session.projectId)
    }
  })

  // An agent in a terminal says nothing but its title: it asks, or it is done.
  agentTitles.subscribe((key, now, before) => {
    set((s) => {
      const { [key]: _, ...titles } = s.titles
      return { titles: now ? { ...titles, [key]: now } : titles }
    })
    if (before !== 'working' || !now) {
      return
    }
    const s = get()
    const id = key.slice(key.indexOf(':') + 1)
    const own = key.startsWith('cli:') ? findSession(s, id) : undefined
    const about = own ?? terminalChat(s, id)
    const title = about?.title ?? i18n.t('notify.shell')
    // An agent in a plain terminal is found there, not in the chat it was opened from.
    const tab = own ? undefined : ({ kind: 'terminal', id } as const)
    if (now === 'idle') {
      notify('reply', i18n.t('queue.replyReady'), title, about, tab)
      if (own) {
        endedUnseen(own)
      }
      return
    }
    const account = accountOf(s, about?.accountId)?.name
    notify(
      'permission',
      account ? i18n.t('notify.permissionTitle', { account }) : i18n.t('notify.permission'),
      i18n.t('notify.questionBody', { title }),
      about,
      tab
    )
  })

  /** Marks a chat whose reply just ended as unread, unless the user is looking at it. */
  function endedUnseen(session: Session) {
    if (!session.unread && !viewed(get(), session.id)) {
      void attempt(() => api.sessionsUpdate(session.id, { unread: true })).then(() =>
        refreshSessions(session.projectId)
      )
    }
  }

  /** Notifies that a shell or saved command (not a CLI view) exited. */
  function terminalFinished(key: string, code: number | null) {
    const [kind, id] = key.split(':')
    if (kind !== 'terminal' && kind !== 'command') {
      return
    }
    const s = get()
    const command = Object.values(s.commands)
      .flat()
      .find((c) => c.id === id)
    const projectId =
      command?.projectId ??
      Object.entries(s.terminalsByProject).find(([, list]) => list.some((t) => t.id === id))?.[0]
    const project = s.projects.find((p) => p.id === projectId)?.name ?? ''
    notify(
      'terminal',
      i18n.t('notify.terminalTitle', { project }),
      i18n.t('notify.terminalBody', {
        name: (command && commandName(command)) ?? i18n.t('notify.shell'),
        code: code ?? '?'
      }),
      terminalChat(s, id),
      { kind, id }
    )
  }

  /** Limit windows already reported, so each is reported once. */
  const limitsSeen = new Set<string>()
  /** The same for those nearly reached. */
  const limitsNear = new Set<string>()
  /** Sessions whose turn just hit a limit: their failed turn_end isn't reported again. */
  const limitedSessions = new Set<string>()

  /** Sends the notifications a live event calls for. */
  function notifyFor(sessionId: string, event: AgentEvent) {
    const session = findSession(get(), sessionId)
    if (!session) {
      return
    }
    const account = accountOf(get(), session.accountId)?.name ?? ''
    if (event.type === 'limit') {
      // Mostly announced already by the usage reading that came before it.
      if (!limitedSessions.has(sessionId)) {
        limitedSessions.add(sessionId)
        notify('failure', i18n.t('notify.limitTitle', { account }), session.title, session)
      }
    } else if (event.type === 'permission_request') {
      // Nexum answers "Always allow" requests itself right after; only an
      // unanswered one is worth interrupting for.
      setTimeout(() => {
        if (!findSession(get(), sessionId)) {
          return
        } // deleted meanwhile
        const list = get().events[sessionId] ?? []
        const at = list.findIndex(
          (t) => t.event.type === 'permission_request' && t.event.id === event.id
        )
        // Answered, or the turn ended (Stop, exit): nothing is waiting any more.
        const settled = list
          .slice(at + 1)
          .some(
            (t) =>
              (t.event.type === 'permission_answered' && t.event.id === event.id) ||
              t.event.type === 'turn_end' ||
              t.event.type === 'exited'
          )
        if (!settled) {
          wake(sessionId)
          notify(
            'permission',
            i18n.t('notify.permissionTitle', { account }),
            questionsOf(event.tool, event.input)
              ? i18n.t('notify.questionBody', { title: session.title })
              : i18n.t('notify.permissionBody', { title: session.title, tool: event.tool }),
            session
          )
        }
      }, 1500)
    } else if (event.type === 'turn_end') {
      // A turn cut short by a limit was already announced by "Limit reached".
      const limited = limitedSessions.delete(sessionId)
      if (!event.is_error) {
        // A step towards a goal is no answer yet.
        if (!pursues(sessionId)) {
          notify('reply', i18n.t('queue.replyReady'), session.title, session)
        }
      } else if (!limited) {
        notify('failure', i18n.t('notify.failedTitle', { account }), session.title, session)
      }
    } else if (event.type === 'usage') {
      for (const r of limitsReached(session.accountId, event, limitsSeen)) {
        limitedSessions.add(sessionId)
        const limit = i18n.t(`notify.${r.window}`)
        const time = r.resetsAt
          ? new Date(r.resetsAt).toLocaleString(i18n.language, {
              weekday: 'short',
              hour: '2-digit',
              minute: '2-digit'
            })
          : null
        notify(
          'failure',
          i18n.t('notify.limitTitle', { account }),
          time ? i18n.t('notify.resets', { limit, time }) : limit,
          session
        )
      }
      for (const r of limitsReached(session.accountId, event, limitsNear, NEAR)) {
        // One that is full already was announced as that.
        if (r.pct < 100) {
          notify(
            'near',
            i18n.t('notify.nearTitle', { account }),
            i18n.t(`notify.${r.window}Near`, { pct: Math.round(r.pct) }),
            session
          )
        }
      }
    }
  }

  /** Whether `load` already listens for session events from the phone. */
  let remoteListening = false
  /** Whether `load` already listens for team changes. */
  /** A turn the phone started (`session://event`): which chat, and the event. */
  const remoteEvent = z.object({ sessionId: z.string(), event: s.agentEventSchema })
  let teamsListening = false
  /** Whether `load` already listens for automations. */
  let automationsListening = false
  /** Whether `load` already listens for bots. */
  let botsListening = false
  let chatsListening = false
  /** Whether `load` already listens for background limits readings. */
  let usageListening = false
  /** Whether `load` already listens for background task changes. */
  let tasksListening = false
  /** Whether the event for paths a new worktree did not get is listened to. */
  let leftOutListening = false

  /** Chats that came from another window mid-reply: what was said on the way may be missing. */
  const patchy = new Set<string>()

  /**
   * Stores one live event for its own session, whichever session is on screen. `heard`: the turn
   * was started in another window or on the phone.
   */
  function onEvent(sessionId: string, event: AgentEvent, heard = false) {
    // `openCli` adds its divider itself; the live copy would duplicate it.
    if (event.type === 'cli_view') {
      return
    }
    if (event.type === 'goal') {
      noteGoal(sessionId, event.goal)
      return
    }
    if (heard && !(sessionId in get().events) && !loading.has(sessionId)) {
      // Its stored history has to come first, or opening the chat would show only what follows.
      if (isMain) {
        // Text still being written is stored only later: read again when the turn ends.
        patchy.add(sessionId)
        void loadHistory(sessionId)
      }
    } else {
      append(sessionId, event)
    }
    if (event.type === 'not_read' && event.queued) {
      void useFollowUps.getState().load()
    }
    if (event.type === 'turn_end' && patchy.delete(sessionId)) {
      void reread(sessionId)
    }
    rememberCommands(sessionId, event)
    if (isMain) {
      sideEffects(sessionId, event)
    }
    const session = findSession(get(), sessionId)
    if (!session) {
      return
    }
    if (
      event.type === 'user_message' ||
      event.type === 'turn_end' ||
      event.type === 'idle' ||
      event.type === 'exited'
    ) {
      // Every window hears the event itself, so none has to be told.
      const read = refreshSessions(session.projectId, true)
      if (isMain) {
        void read.then(() => goesOn(sessionId, event))
      }
    }
    if (event.type === 'turn_started') {
      void refreshSessions(session.projectId, true)
    }
    if (event.type === 'turn_end' || event.type === 'exited') {
      void get().refreshAccount(session.accountId)
    }
    // The agent may have changed files.
    if (event.type === 'turn_end') {
      void get().refreshGit({ sessionId })
      void get().refreshCounts(session.projectId)
    }
  }

  /** Adds a live event to its chat. */
  function append(sessionId: string, event: AgentEvent) {
    set((s) => {
      const list = s.events[sessionId] ?? []
      const last = list.at(-1)
      const at = Date.now()
      // A reply streams as thousands of small pieces: joined into one event,
      // the list stays short (the transcript joins them the same way, and
      // stored history already has them joined).
      const next =
        (event.type === 'text_delta' && last?.event.type === 'text_delta') ||
        (event.type === 'thinking' && last?.event.type === 'thinking')
          ? [...list.slice(0, -1), { event: { ...event, text: last.event.text + event.text }, at }]
          : [...list, { event, at }]
      return { events: { ...s.events, [sessionId]: next } }
    })
  }

  /** Ends a chat's snooze early: something in it needs the user. */
  function wake(sessionId: string) {
    if (findSession(get(), sessionId)?.snoozedUntil) {
      void get().updateSession(sessionId, { snoozedUntil: null })
    }
  }

  /** What an event calls for once, whichever windows are open: the main one does it. */
  function sideEffects(sessionId: string, event: AgentEvent) {
    notifyFor(sessionId, event)
    if (
      event.type === 'user_message' ||
      event.type === 'error' ||
      event.type === 'limit' ||
      (event.type === 'turn_end' && event.is_error)
    ) {
      wake(sessionId)
    }
    if (event.type === 'limit') {
      useLimits.getState().hit(sessionId, event)
    } else if (event.type === 'user_message') {
      useLimits.getState().wentOn(sessionId)
    }
    const session = findSession(get(), sessionId)
    // A reply that ended out of sight waits as unread until the chat is opened; a failure has its
    // own mark (Orca's rule).
    if (event.type === 'turn_end' && !event.is_error && session) {
      endedUnseen(session)
      const asked = (get().events[sessionId] ?? []).flatMap(({ event: e }) =>
        e.type === 'user_message' ? [e.text] : []
      )
      // Still called after its first message: nobody has named it.
      if (
        useChatPrefs.getState().writeTitles &&
        asked.length === 1 &&
        !session.parentSessionId &&
        session.title === draftTitle(asked[0])
      ) {
        void get().writeTitle(sessionId, true)
      }
    }
  }

  /** After a turn, once the chats have been read again: its waiting messages are sent, or held back. */
  function goesOn(sessionId: string, event: AgentEvent) {
    const failed =
      (event.type === 'exited' || (event.type === 'turn_end' && event.is_error)) &&
      // The old account's process ending is part of the move.
      !useLimits.getState().switching[sessionId]
    const queue = useFollowUps.getState()
    if (failed) {
      void queue.pause(sessionId, true).then(() => {
        // Not on an exit: a waiting chat's idle process ending changes nothing.
        if (event.type === 'turn_end') {
          void useLimits.getState().stopped(sessionId)
        }
      })
    } else if (event.type !== 'user_message') {
      void queue.next(sessionId)
    }
  }

  /** Queued items being sent right now. */
  const sendingQueued = new Set<string>()

  /** Claims and sends one queued item; on failure records it in `queueRetry`. */
  async function sendQueuedOnce(
    item: QueueItem,
    retry: State['queueRetry'][string] | undefined,
    manual: boolean
  ) {
    const session = findSession(get(), item.sessionId)
    if (!session) {
      return
    }
    let won: boolean
    try {
      won = await api.queueClaim(item.id)
    } catch (e) {
      // Offline: the runner retries quietly; only a click shows the error.
      if (manual) {
        toastError(e as ApiError)
      }
      return failed(item.id, {})
    }
    // Another device is sending it: show that on the card and stop asking.
    if (!won) {
      return failed(item.id, { lost: true })
    }
    let target = retry?.sessionId ?? session.id
    let text = retry?.text ?? item.prompt
    if (session.originDevice !== null && !retry?.sessionId) {
      const r = await attempt(() => api.sessionsContinueHere(session.id, session.accountId))
      if (!r) {
        return failed(item.id, {})
      }
      const p = r.session.projectId
      set((s) => ({
        sessions: { ...s.sessions, [p]: [...(s.sessions[p] ?? []), r.session] },
        events: { ...s.events, [r.session.id]: [] }
      }))
      target = r.session.id
      text = `${r.text}\n\n${item.prompt}`
    }
    if (!(await get().send({ sessionId: target }, text))) {
      return failed(item.id, target === session.id ? {} : { sessionId: target, text })
    }
    await attempt(() => api.queueRemove(item.id))
    set((s) => {
      const queueRetry = { ...s.queueRetry }
      delete queueRetry[item.id]
      return { queueRetry }
    })
    notify('queued', i18n.t('queue.sentTitle'), session.title, session)
  }

  /** Records a failed queued send, keeping the chat a continued send made. */
  function failed(id: string, keep: { sessionId?: string; text?: string; lost?: boolean }) {
    set((s) => ({ queueRetry: { ...s.queueRetry, [id]: { failedAt: Date.now(), ...keep } } }))
  }

  /** Runs a summarizing call ("Continue here", "Hand off") for `sessionId`
   * and opens the session it made, with the summary in its composer. */
  async function summarized(
    sessionId: string,
    run: () => Promise<{ session: Session; text: string }>
  ) {
    set({ continuing: sessionId })
    const r = await attempt(run)
    set({ continuing: null })
    if (!r) {
      return
    }
    const p = r.session.projectId
    set((s) => ({
      sessions: { ...s.sessions, [p]: [...(s.sessions[p] ?? []), r.session] },
      events: { ...s.events, [r.session.id]: [] },
      prefill: { ...s.prefill, [r.session.id]: r.text }
    }))
    await get().open({ kind: 'session', id: r.session.id, view: 'chat' })
    return r.session
  }

  /** Adds a forked chat to the list; opening it loads its copied transcript. */
  function listCopy(fork: Session) {
    set((s) => ({
      sessions: { ...s.sessions, [fork.projectId]: [...(s.sessions[fork.projectId] ?? []), fork] }
    }))
  }

  /** What the draft asks for, titled by its first line; undefined without an account. */
  function draftRequest(
    projectId: string,
    text: string,
    draft = get().draft
  ): api.NewSession | undefined {
    const useWorktree = draftWorktree({ ...get(), draft }, projectId)
    const host = draftHost({ ...get(), draft }, projectId)
    const account = host
      ? accountOf(get(), host.accountId)
      : draftAccount({ ...get(), draft }, projectId)
    if (!account) {
      return undefined
    }
    const { choice, link, parent } = draftParts(draft, projectId)
    const names = draftNames(useWorktree ? choice : null, link, text)
    const settings = useHooks.getState().views[projectId]?.settings.repos
    const rows = repoRows(get().repos[projectId], settings, choice)
    return {
      projectId,
      accountId: account.id,
      client: account.client,
      title: names.title,
      link: link?.url ?? null,
      ...(choice?.at && { worktreePath: choice.at.path }),
      nestParentId: parent && findSession(get(), parent.sessionId) ? parent.sessionId : null,
      model: draft.model,
      effort: draft.effort,
      permissionMode: draft.permissionMode,
      // The draft is shared by every project: a choice made elsewhere can't force one here.
      useWorktree,
      ...(useWorktree && {
        branch: names.branch,
        base: choice?.base ?? null,
        ...(host && { host: host.id }),
        ...(rows.length > 0 && {
          repos: rows.filter((r) => r.on).map(({ name, base }) => ({ name, base }))
        })
      })
    }
  }

  /**
   * Sends `prompt` to `client` in a new chat of the project. The draft being written is left
   * alone: the chat takes only its account and options, when they are the same CLI's.
   */
  async function askAgent(projectId: string, client: ClientKind, prompt: string) {
    const { draft, accounts } = get()
    const own = accounts.find((a) => a.id === draft.accountId)?.client === client
    const accountId = own ? draft.accountId : accounts.find((a) => a.client === client)?.id
    if (!accountId) {
      return toastError({ code: 'command.no_account', message: client })
    }
    // Whether it gets a worktree depends on the project's git state, and the branch on its emoji.
    await Promise.all([get().refreshGit({ projectId }), hasEmoji(prompt) && loadEmoji()])
    const request = draftRequest(projectId, prompt, {
      ...(own ? draft : { ...draft, model: null, effort: null, permissionMode: null }),
      accountId,
      worktree: null,
      link: null,
      parent: null
    })
    if (request?.useWorktree) {
      const id = useCreating
        .getState()
        .start(request, draft.runSetup, { text: prompt, attachments: [] })
      return get().open({ kind: 'creating', id })
    }
    const session = request && (await attempt(() => api.sessionsCreate(request)))
    if (session) {
      get().addSession(session)
      await get().open({ kind: 'session', id: session.id, view: 'chat' })
      await get().send({ sessionId: session.id }, prompt)
    }
  }

  /** Shows `content` in place of the project's draft tab. */
  async function replaceDraft(projectId: string, content: TabContent) {
    const draftKey = `draft:${projectId}`
    if (groupOf(get().layouts[projectId] ?? EMPTY_LAYOUT, draftKey)) {
      setLayout(projectId, (l) =>
        tabs.activateTab(tabs.swapTab(l, draftKey, content), tabKey(content))
      )
    } else {
      await get().open(content)
    }
  }

  /** The project a git target's folder belongs to. */
  function projectOfTarget(target: GitTarget): string | undefined {
    return 'projectId' in target
      ? target.projectId
      : findSession(get(), target.sessionId)?.projectId
  }

  /** Runs a session's landing action unless one already runs for it: `gh pr create` twice opens two PRs. */
  async function landOnce(sessionId: string, which: 'pr' | 'merge', run: () => Promise<void>) {
    if (get().landing[sessionId]) {
      return
    }
    set((s) => ({ landing: { ...s.landing, [sessionId]: which } }))
    try {
      await run()
    } finally {
      set((s) => {
        const rest = { ...s.landing }
        delete rest[sessionId]
        return { landing: rest }
      })
    }
  }

  /** Runs a git action; a failure is kept for the panel, a success clears
   * it and refreshes the target's status and its project's counts. */
  async function gitAction(target: GitTarget, run: () => Promise<unknown>): Promise<boolean> {
    const key = targetKey(target)
    try {
      await run()
    } catch (e) {
      statusErrors.delete(key)
      set((s) => ({ gitOutput: { ...s.gitOutput, [key]: e as ApiError } }))
      return false
    }
    set((s) => {
      const rest = { ...s.gitOutput }
      delete rest[key]
      return { gitOutput: rest }
    })
    const projectId = projectOfTarget(target)
    await Promise.all([
      get().refreshGit(target),
      projectId ? get().refreshCounts(projectId) : undefined
    ])
    return true
  }

  /** The terminals taken up so far, by PTY id. */
  const taken = new Set<string | null>()
  let asked: ReturnType<typeof terminalsBack> | null = null
  /** Asks for the terminals that went on, once for two loads at the same time. */
  function askBack(has: Parameters<typeof terminalsBack>[0]) {
    asked ??= terminalsBack(has).finally(() => (asked = null))
    return asked
  }

  /** The SSH hosts asked already: a line that dropped and came back changes nothing here. */
  const askedHosts = new Set<string>()
  /** `host` is connected: takes up what went on there while the app was closed. */
  async function hostBack(host: string) {
    if (askedHosts.has(host)) {
      return
    }
    askedHosts.add(host)
    const { projects, sessions, commands } = get()
    const back = await terminalsBack(
      (tab) =>
        tab.kind === 'floating' ||
        (projects.some((p) => p.id === tab.projectId) &&
          (tab.kind === 'terminal' ||
            !!(tab.kind === 'cli' ? sessions : commands)[tab.projectId]?.some(
              (c) => c.id === tab.id
            ))),
      host
    )
    if (!back) {
      // Gone again already.
      askedHosts.delete(host)
      return
    }
    takeUp(back)
    await chatsBack(undefined, host)
  }

  /** Starts the shell of the terminal `shell`, in `target` or where its chat works. */
  function shellOpener(
    projectId: string,
    shell: { id: string; name?: string; session?: string },
    target?: api.GitTarget
  ): Opener {
    const where = target ?? (shell.session ? { sessionId: shell.session } : { projectId })
    return (c, r, ch) =>
      api.ptyOpenShell(
        where,
        c,
        r,
        ch,
        useOwnHistory.getState().on,
        noteFor({ kind: 'terminal', projectId, ...shell })
      )
  }

  /**
   * Goes on with terminals that ran while the app was closed; one whose tab was lost gets one.
   * Where the computer restarted, a new shell stands under the last text.
   */
  function takeUp(all: Back[]) {
    for (const { tab, from, lost } of all) {
      const known = taken.has(from.id)
      taken.add(from.id)
      if (tab.kind === 'floating') {
        if (!known) {
          useFloating.getState().resume(tab, { from, lost })
        }
        continue
      }
      if (tab.kind === 'cli' && lost) {
        // Its chat offers Restart, which opens the agent's terminal again.
        setView(tab.id, 'chat')
        terminalEnded(tab.id, 1)
        continue
      }
      if (tab.kind === 'cli') {
        setView(tab.id, 'cli')
        if (!known) {
          void attempt(() => api.sessionsCliBack(tab.id, from.id ?? ''))
          void terminals.adopt(keyOfTab(tab), from)
        }
        continue
      }
      const { kind, projectId, ...shell } = tab
      // Also for one that is known: the other of two loads has just set the stored layout.
      const content: TabContent = { kind, id: tab.id }
      setLayout(projectId, (l) => (groupOf(l, tabKey(content)) ? l : addQuietly(l, content)))
      if (known) {
        continue
      }
      if (kind === 'terminal') {
        set((s) => ({
          terminalsByProject: {
            ...s.terminalsByProject,
            [projectId]: [...(s.terminalsByProject[projectId] ?? []), shell]
          }
        }))
      }
      if (lost) {
        void terminals.start(keyOfTab(tab), shellOpener(projectId, shell), from)
        continue
      }
      void terminals.adopt(keyOfTab(tab), from)
    }
  }

  return {
    ...initialState,

    async load() {
      const before = get()
      try {
        await api.appStatus()
      } catch (e) {
        set({ ready: e as ApiError })
        return
      }
      const loaded = await attempt(() => Promise.all([api.accountsList(), api.projectsList()]))
      if (!loaded) {
        return
      }
      // Hand-overs and team ends come from the backend's watcher.
      if (!teamsListening) {
        teamsListening = true
        void listen('team://changed', () => void get().refreshTeams())
      }
      if (!automationsListening) {
        automationsListening = true
        void listen('automations://changed', async () => {
          await useAutomations.getState().load()
          // A run's chat is made by the backend: its project's list has to be read for it.
          const going = (useAutomations.getState().list ?? []).filter(({ setup, lastRun: r }) => {
            const known = get().sessions[setup.projectId]?.some((x) => x.id === r?.sessionId)
            return r?.sessionId && (!known || r.status === 'running')
          })
          new Set(going.map((a) => a.setup.projectId)).forEach((p) => void refreshSessions(p))
        })
      }
      if (!botsListening) {
        botsListening = true
        void listen('bots://changed', () => void useBots.getState().load())
        void listen('ssh://changed', () => void useHosts.getState().load())
      }
      // The `nexum` command or a bot made or changed a chat.
      if (!chatsListening) {
        chatsListening = true
        void listenTo(
          'sessions://changed',
          z.string(),
          (project) => void refreshSessions(project, true)
        )
        void listenTo('crew://changed', z.string(), (chat) => void useCrews.getState().load(chat))
      }
      // The backend read an account's limits in the background.
      if (!usageListening) {
        usageListening = true
        void listenTo('usage://updated', z.string(), async (id) => {
          const usage = await attempt(() => api.usageLatest(id))
          set((s) => ({ usage: { ...s.usage, [id]: usage ?? null } }))
        })
      }
      // One-shot runs and limits readings, for Background tasks.
      if (!tasksListening) {
        tasksListening = true
        void listenTo('tasks://changed', z.array(s.taskSchema), (tasks) => set({ tasks }))
        void attempt(() => api.tasksList()).then((tasks) => tasks && set({ tasks }))
      }
      if (!leftOutListening) {
        leftOutListening = true
        void listenTo('worktree://left-out', z.array(z.string()), toastLeftOut)
        // The cleanup rules archived chats.
        void listen('cleanup://ran', () =>
          get().projects.forEach((p) => void refreshSessions(p.id))
        )
      }
      // Turns the phone starts stream here, so an open chat shows them live.
      if (!remoteListening) {
        remoteListening = true
        void listenTo('session://event', remoteEvent, (e) => onEvent(e.sessionId, e.event, true))
      }
      const [accountsRead, projectsRead] = loaded
      void attempt(() => api.sshKnownAccounts()).then(
        (hostAccounts) => hostAccounts && set({ hostAccounts })
      )
      const perProject = await Promise.all(
        projectsRead.map((p) =>
          Promise.all([
            attempt(() => api.sessionsList(p.id)),
            attempt(() => api.commandsList(p.id)),
            attempt(() => api.layoutsGet(p.id)),
            attempt(() => api.teamsList(p.id)),
            attempt(() => api.sectionsList(p.id))
          ])
        )
      )
      const lists = new Map(projectsRead.map((p, i) => [p.id, perProject[i]]))
      const everywhere = await attempt(() => api.commandsList(null))
      /** Whether there still is what a terminal belongs to. */
      const hasPlace = (tab: Back['tab']) =>
        tab.kind === 'floating' ||
        projectsRead.some(
          (p, i) =>
            p.id === tab.projectId &&
            (tab.kind === 'terminal' ||
              perProject[i][tab.kind === 'cli' ? 0 : 1]?.some((c) => c.id === tab.id))
        )
      // Once: every sync loads anew, and by then this window has them.
      const starting = isMain && get().ready !== 'ok'
      const back = starting ? await askBack(hasPlace) : []
      const unsent = (starting && (await attempt(() => api.draftsList()))) || []
      const shells = new Set([
        ...(back ?? []).map((b) => b.tab.id),
        ...Object.values(get().terminalsByProject).flatMap((all) => all.map((t) => t.id))
      ])
      const now = get()
      const projects = withChanges(projectsRead, before.projects, now.projects)
      const accounts = withChanges(accountsRead, before.accounts, now.accounts)
      const sessions: State['sessions'] = {}
      const commands: State['commands'] = {}
      const teams: State['teams'] = {}
      const sections: State['sections'] = {}
      const layouts: Record<string, ProjectLayout> = {}
      for (const { id } of projects) {
        // A list that couldn't be read stays as it was.
        const [chats, saved, layout, team, groups] = lists.get(id) ?? []
        const [hadChats, hasChats] = [before.sessions[id] ?? [], now.sessions[id] ?? []]
        const [hadSaved, hasSaved] = [before.commands[id] ?? [], now.commands[id] ?? []]
        sessions[id] = chats ? withChanges(chats, hadChats, hasChats) : hasChats
        commands[id] = saved ? withChanges(saved, hadSaved, hasSaved) : hasSaved
        teams[id] = team ?? now.teams[id] ?? []
        sections[id] = groups ?? now.sections[id] ?? []
        const known = new Set([...sessions[id], ...commands[id]].map((x) => x.id))
        const gone = new Set(
          [...hadChats, ...hadSaved].flatMap((x) => (known.has(x.id) ? [] : [x.id]))
        )
        // While the window is open its own tabs count, not those another computer saved.
        const open = starting ? undefined : now.layouts[id]
        const shown = open
          ? mapTabs(open, (c) => withoutGone(c, id, gone))
          : isMain
            ? parseLayout(layout ?? null, {
                sessions: new Set(sessions[id].map((x) => x.id)),
                commands: new Set(commands[id].map((x) => x.id)),
                terminals: shells
              })
            : // An extra window has only what it was given.
              EMPTY_LAYOUT
        layouts[id] = mapTabs(shown, (c) => (windowOf(tabKey(c)) ? null : c))
      }
      // Last: a project's own command is found in its project first.
      commands[''] = everywhere ?? now.commands[''] ?? []
      const panels = starting ? parseTabs(localStorage.getItem(TABS_KEY)) : now.panelTabs
      const has = (id: string) => projects.some((p) => p.id === id)
      set({
        ready: 'ok',
        accounts,
        projects,
        sessions,
        commands,
        teams,
        sections,
        layouts,
        // Before any message box is drawn: it starts with this.
        prefill: { ...Object.fromEntries(unsent.map((d) => [d.id, d.text])), ...now.prefill },
        prefillFiles: {
          ...Object.fromEntries(unsent.map((d) => [d.id, d.files])),
          ...now.prefillFiles
        },
        // Tabs saved for a project that is gone go with it.
        panelTabs: Object.fromEntries(Object.entries(panels).filter(([id]) => has(id))),
        activeProject:
          !starting && now.activeProject && has(now.activeProject)
            ? now.activeProject
            : (projects[0]?.id ?? null),
        status: Object.fromEntries(
          accounts.map((a) => [a.id, (!starting && now.status[a.id]) || ('unknown' as const)])
        )
      })
      // Nothing to go back to: the new chat's screen, with the panel closed.
      if (starting && onNewChat(get())) {
        set({ rightPanel: false })
      }
      if (back) {
        takeUp(back)
      } else {
        // The background program is slow to start (a virus scanner, a busy computer).
        setTimeout(() => void terminalsBack(hasPlace).then((late) => late && takeUp(late)), 10_000)
      }
      void get().refreshQueue()
      void useFollowUps
        .getState()
        .load()
        .then(() => (starting ? chatsBack() : undefined))
      if (starting) {
        onConnected((host) => void hostBack(host))
        for (const row of useHosts.getState().list ?? []) {
          if (isOn(row)) {
            void hostBack(row.host.id)
          }
        }
      }
      if (!starting) {
        for (const { id, originDevice } of Object.values(sessions).flat()) {
          if (originDevice !== null && id in get().events) {
            void readSynced(id)
          }
        }
      }
      // Sessions restored into panes need their history.
      for (const l of Object.values(layouts)) {
        for (const p of allTabs(l)) {
          if (p.kind === 'session') {
            void loadHistory(p.id)
          }
        }
      }
      await Promise.all(accounts.map((a) => get().refreshAccount(a.id)))
    },

    async refreshTeams() {
      const projects = get().projects
      const lists = await Promise.all(projects.map((p) => attempt(() => api.teamsList(p.id))))
      set((s) => ({
        teams: {
          ...s.teams,
          ...Object.fromEntries(
            projects.flatMap((p, i) => (lists[i] ? [[p.id, lists[i]] as const] : []))
          )
        }
      }))
    },

    async createTeam(newTeam) {
      const team = await attempt(() => api.teamCreate(newTeam))
      if (!team) {
        return false
      }
      await Promise.all([refreshSessions(team.projectId), get().refreshTeams()])
      get().openTeam(team)
      return true
    },

    async createCoordinator(coordinator) {
      const chat = await attempt(() => api.coordinatorCreate(coordinator))
      if (!chat) {
        return false
      }
      await refreshSessions(chat.projectId)
      await get().open({ kind: 'session', id: chat.id, view: 'chat' })
      return true
    },

    openTeam(team) {
      const panes = ['planner', 'builder', 'reviewer'].flatMap((role): TabContent[] => {
        const id = team.agents.find((a) => a.role === role)?.sessionId
        return id ? [{ kind: 'session', id, view: 'chat' }] : []
      })
      set({ activeProject: team.projectId })
      if (panes.length) {
        setLayout(team.projectId, () => columns(...panes))
      }
      for (const p of panes) {
        if (p.kind === 'session') {
          void loadHistory(p.id)
        }
      }
    },

    async sendHandOver(id, to, text) {
      await attempt(() => api.teamSendHandover(id, to ?? null, text ?? null))
      await get().refreshTeams()
    },

    async dismissHandOver(id) {
      await attempt(() => api.teamDismissHandover(id))
      await get().refreshTeams()
    },

    async openAt(sessionId, seq) {
      const there = windowOf(`session:${sessionId}`)
      if (there) {
        return showIn(there, 'openAt', sessionId, seq)
      }
      // Stored messages load one event each, in order: message `seq` is event `seq - 1`.
      set({ jump: { sessionId, index: seq - 1 } })
      await get().open({ kind: 'session', id: sessionId, view: 'chat' })
    },

    clearJump() {
      set({ jump: null })
    },

    loadHistory,

    async open(requested, draft) {
      if (draft) {
        set({ draft })
      }
      // A side chat shows in its main chat's panel, never in a pane of its own.
      const side = requested?.kind === 'session' ? findSession(get(), requested.id) : undefined
      const main = side?.parentSessionId && findSession(get(), side.parentSessionId)
      if (side && main) {
        set((s) => ({ sideChats: { ...s.sideChats, [main.id]: side.id } }))
        await get().open({ kind: 'session', id: main.id, view: 'chat' })
        showKind('sidechat')
        return loadHistory(side.id)
      }
      const content = liveView(requested)
      const projectId = projectOf(get(), content)
      if (!projectId || !content) {
        return
      }
      // An extra window has no way back from another project's tabs.
      const there = homeOf(content) ?? (isMain || projectId === get().activeProject ? null : MAIN)
      if (there) {
        const { draft } = get()
        const parts = content.kind === 'draft' && (draft.parent || draft.worktree || draft.link)
        return showIn(there, 'open', content, ...(parts ? [draft] : []))
      }
      // Opening something means showing it, whichever screen is up.
      set({ activeProject: projectId, screen: 'work' })
      // A new chat has the room to itself; the kept choice stays for the others.
      if (content.kind === 'draft') {
        set({ rightPanel: false })
      }
      useSettings.getState().close()
      const l = get().layouts[projectId] ?? EMPTY_LAYOUT
      // Already open: show it as it is (a CLI view stays a CLI view).
      const open = groupOf(l, tabKey(content))
      setLayout(projectId, (x) =>
        open ? tabs.activateTab(x, tabKey(content)) : openTab(x, content)
      )
      if (content.kind === 'session') {
        // Opening a chat reads it.
        if (findSession(get(), content.id)?.unread) {
          void get().updateSession(content.id, { unread: false })
        }
        await loadHistory(content.id)
      }
    },

    readShown() {
      const shown = focusedContent(get())
      const session = shown?.kind === 'session' ? findSession(get(), shown.id) : undefined
      if (session?.unread && viewed(get(), session.id)) {
        void get().updateSession(session.id, { unread: false })
      }
    },

    focusGroup(id) {
      editActive((l) => tabs.focusGroup(l, id))
    },

    activateTab(key) {
      editActive((l) => tabs.activateTab(l, key))
    },

    swapTab(projectId, key, content) {
      setLayout(projectId, (l) => tabs.swapTab(l, key, content))
    },

    openBehind(projectId, key, content) {
      setLayout(projectId, (l) => tabs.addBehind(l, key, content))
    },

    addSession(session) {
      const p = session.projectId
      added += 1
      set((s) => ({
        sessions: { ...s.sessions, [p]: [...(s.sessions[p] ?? []), session] },
        events: { ...s.events, [session.id]: [] }
      }))
    },

    clearPrefill(id) {
      const { [id]: _text, ...prefill } = get().prefill
      const { [id]: _files, ...prefillFiles } = get().prefillFiles
      set({ prefill, prefillFiles })
    },

    keepTyped(id, text, attachments) {
      const files = attachments.flatMap((a) => ('path' in a ? [a.path] : []))
      get().clearPrefill(id)
      set((s) => ({
        prefill: text ? { ...s.prefill, [id]: text } : s.prefill,
        prefillFiles: files.length > 0 ? { ...s.prefillFiles, [id]: files } : s.prefillFiles
      }))
    },

    closeTab(key) {
      const tab = allTabs(activeLayout(get())).find((t) => tabKey(t) === key)
      if (tab && !heldOpen(tab)) {
        editActive((l) => tabs.closeTab(l, key))
      }
    },

    closeOtherTabs(key) {
      editActive((l) => {
        const g = groupOf(l, key)
        return (g?.tabs ?? []).reduce(
          (x, t) => (tabKey(t) === key || heldOpen(t) ? x : tabs.closeTab(x, tabKey(t))),
          l
        )
      })
    },

    moveTab(dropped, groupId, index) {
      const id = get().activeProject
      const content = liveView(dropped)
      // Another project's item would sit in two layouts at once.
      if (!id || projectOf(get(), content) !== id) {
        return
      }
      const key = tabKey(content)
      editActive((l) =>
        tabs.moveTab(groupOf(l, key) ? l : openTab(l, content, groupId), key, groupId, index)
      )
      if (content.kind === 'session') {
        void loadHistory(content.id)
      }
    },

    splitTab(dropped, groupId, edge) {
      const id = get().activeProject
      const content = liveView(dropped)
      if (!id || projectOf(get(), content) !== id) {
        return
      }
      const before = Object.keys(activeLayout(get()).groups).length
      editActive((l) => splitWith(l, content, groupId, edge))
      const groups = Object.keys(activeLayout(get()).groups).length
      if (groups > before) {
        track({ event: 'pane_split', properties: { panes: groups } })
      }
      if (content.kind === 'session') {
        void loadHistory(content.id)
      }
    },

    closeGroup(id) {
      editActive((l) => tabs.closeGroup(l, id))
    },

    setSplitRatio(path, ratio) {
      editActive((l) => tabs.setRatio(l, path, ratio))
    },

    cycleTab(step, sameKind) {
      editActive((l) => tabs.cycleTab(l, step, sameKind))
    },

    recentTab() {
      editActive(tabs.recentTab)
    },

    async openTerminal(projectId, target, split, command) {
      const id = crypto.randomUUID()
      const shell = {
        id,
        ...(command && { name: commandName(command) }),
        ...(target && 'sessionId' in target && { session: target.sessionId })
      }
      set((s) => ({
        terminalsByProject: {
          ...s.terminalsByProject,
          [projectId]: [...(s.terminalsByProject[projectId] ?? []), shell]
        }
      }))
      const content: TabContent = { kind: 'terminal', id }
      if (split) {
        set({ activeProject: projectId, screen: 'work' })
        setLayout(projectId, (l) => splitWith(l, content, split.group, split.edge))
      } else {
        await get().open(content)
      }
      await terminals.start(
        `terminal:${id}`,
        reported(shellOpener(projectId, shell, target ?? { projectId }))
      )
      if (command) {
        await terminals.type(`terminal:${id}`, command.command, command.appendEnter)
      }
    },

    async closeTerminal(id) {
      clearEverywhere({ kind: 'terminal', id })
      set((s) => ({
        terminalsByProject: Object.fromEntries(
          Object.entries(s.terminalsByProject).map(([p, list]) => [
            p,
            list.filter((t) => t.id !== id)
          ])
        )
      }))
      await terminals.kill(`terminal:${id}`)
    },

    async saveCommand(input, id) {
      const saved = await attempt(() => api.commandsSave(id ?? null, input))
      if (!saved) {
        return false
      }
      const home = saved.projectId ?? ''
      const before = Object.values(get().commands)
        .flat()
        .find((c) => c.id === saved.id)
      set((s) => {
        const stays = s.commands[home]?.some((c) => c.id === saved.id)
        // One that moved to another project (or to all) leaves the list it was in.
        const commands = Object.fromEntries(
          Object.entries(s.commands).map(([p, list]) => [
            p,
            p === home && stays
              ? list.map((c) => (c.id === saved.id ? saved : c))
              : list.filter((c) => c.id !== saved.id)
          ])
        )
        return {
          commands: stays
            ? commands
            : {
                ...commands,
                [home]: [...(commands[home] ?? []), saved].toSorted(
                  (a, b) => a.createdAt - b.createdAt
                )
              }
        }
      })
      // It lost the tab it ran in (now for every project, or a prompt): what runs there ends.
      if (
        before &&
        runsAlone(before) &&
        (!runsAlone(saved) || saved.projectId !== before.projectId)
      ) {
        clearEverywhere({ kind: 'command', id: saved.id })
        await terminals.kill(`command:${saved.id}`)
      }
      return true
    },

    async removeCommand(id) {
      if ((await attempt(() => api.commandsRemove(id).then(() => true))) !== true) {
        return
      }
      clearEverywhere({ kind: 'command', id })
      set((s) => ({
        commands: Object.fromEntries(
          Object.entries(s.commands).map(([p, list]) => [p, list.filter((c) => c.id !== id)])
        )
      }))
      await terminals.kill(`command:${id}`)
    },

    async runCommand(id) {
      const s = get()
      const c = Object.values(s.commands)
        .flat()
        .find((x) => x.id === id)
      if (c?.agent) {
        return s.activeProject ? askAgent(s.activeProject, c.agent, c.command) : undefined
      }
      if (c && !runsAlone(c)) {
        const project = c.projectId ?? s.activeProject
        const target = project === s.activeProject ? panelTarget(s) : null
        return project ? s.openTerminal(project, target ?? undefined, undefined, c) : undefined
      }
      await get().open({ kind: 'command', id })
      const key = `command:${id}`
      if (!terminals.isRunning(key)) {
        await terminals.start(
          key,
          reported((cols, rows, ch) =>
            api.commandsRun(
              id,
              cols,
              rows,
              ch,
              c?.projectId ? noteFor({ kind: 'command', projectId: c.projectId, id }) : null
            )
          )
        )
      }
    },

    async stopCommand(id) {
      await terminals.kill(`command:${id}`)
    },

    async openCli(sessionId, prompt) {
      const session = findSession(get(), sessionId)
      if (!session) {
        return
      }
      const there = windowOf(`session:${sessionId}`)
      if (there) {
        return showIn(there, 'openCli', sessionId, prompt)
      }
      const key = `cli:${sessionId}`
      // A CLI view whose pane was closed is still running: just show it again.
      if (!terminals.isRunning(key)) {
        let opened = false
        await terminals.start(
          key,
          reported((c, r, ch) =>
            api
              .sessionsOpenCli(
                sessionId,
                prompt ?? null,
                c,
                r,
                ch,
                noteFor({ kind: 'cli', projectId: session.projectId, id: sessionId })
              )
              .then((id) => {
                opened = true
                terminalEnded(sessionId)
                return id
              })
          )
        )
        if (!opened) {
          return
        }
        // The backend stored this divider; adding it here keeps one copy.
        if (sessionId in get().events) {
          set((s) => ({
            events: {
              ...s.events,
              [sessionId]: [...s.events[sessionId], { event: { type: 'cli_view' }, at: Date.now() }]
            }
          }))
        }
      }
      // Switch the tab already showing the session; else open it in the focused group.
      const content: TabContent = { kind: 'session', id: sessionId, view: 'cli' }
      const layout = get().layouts[session.projectId] ?? EMPTY_LAYOUT
      if (groupOf(layout, tabKey(content))) {
        setView(sessionId, 'cli')
      } else {
        await get().open(content)
      }
      await refreshSessions(session.projectId)
    },

    async closeCli(sessionId) {
      const there = windowOf(`session:${sessionId}`)
      if (there) {
        return void (await doIn(there, 'closeCli', sessionId))
      }
      setView(sessionId, 'chat')
      await terminals.kill(`cli:${sessionId}`)
      await backFromCli(sessionId)
      const session = findSession(get(), sessionId)
      if (session) {
        await refreshSessions(session.projectId)
      }
    },

    async send(target, text, attachments = []) {
      let sessionId: string
      if ('draftProjectId' in target) {
        const projectId = target.draftProjectId
        const { link } = draftParts(get().draft, projectId)
        // An emoji is spelled out in the branch's name.
        if (hasEmoji([text, get().draft.worktree?.name, link?.title].join(' '))) {
          await loadEmoji()
        }
        const request = draftRequest(projectId, text)
        if (!request) {
          return false
        }
        if (link) {
          text = text.trim() ? `${text}\n\n${link.url}` : link.url
        }
        // A new worktree takes a while: it is made in the background, holding the message.
        if (request.useWorktree) {
          const id = useCreating
            .getState()
            .start(request, get().draft.runSetup, { text, attachments }, get().draft.worktree)
          drawCreature()
          set((s) => ({ draft: { ...s.draft, worktree: null, link: null, parent: null } }))
          await replaceDraft(projectId, { kind: 'creating', id })
          return true
        }
        const session = await attempt(() => api.sessionsCreate(request))
        if (!session) {
          return false
        }
        get().addSession(session)
        set((s) => ({
          draft: {
            ...s.draft,
            link: null,
            parent: null,
            worktree: s.draft.worktree?.at ? null : s.draft.worktree
          }
        }))
        await replaceDraft(projectId, { kind: 'session', id: session.id, view: 'chat' })
        sessionId = session.id
      } else {
        sessionId = target.sessionId
        // The user goes on, so what waits goes on too, after this turn.
        await useFollowUps.getState().pause(sessionId, false)
      }
      const channel = new Channel<AgentEvent>()
      channel.onmessage = (event) => onEvent(sessionId, event)
      const sent =
        (await attempt(() =>
          api.sessionsSend(sessionId, text, attachments, channel).then(() => true)
        )) ?? false
      if (!sent) {
        // The backend may have marked the session running before the start failed.
        const session = findSession(get(), sessionId)
        if (session) {
          await refreshSessions(session.projectId)
        }
        // The new chat took the draft's place: what it was to say waits in its own box.
        if ('draftProjectId' in target) {
          const paths = attachments.flatMap((a) => ('path' in a ? [a.path] : []))
          intoComposer(sessionId, text, paths, true)
          return true
        }
      }
      return sent
    },

    async answer(sessionId, requestId, decision, answers) {
      await attempt(() =>
        answers
          ? api.sessionsAnswerQuestion(sessionId, requestId, answers)
          : api.sessionsAnswerPermission(sessionId, requestId, decision)
      )
    },

    async answerPlan(sessionId, requestId, answer) {
      await attempt(() => api.sessionsAnswerPlan(sessionId, requestId, answer))
      const session = findSession(get(), sessionId)
      if (session) {
        // An approved plan changes the chat's mode.
        await refreshSessions(session.projectId)
      }
    },

    async sendFollowUps(sessionId, ids) {
      const channel = new Channel<AgentEvent>()
      channel.onmessage = (event) => onEvent(sessionId, event)
      const sent = await attempt(() => api.followUpsSend(sessionId, ids, channel).then(() => true))
      const session = findSession(get(), sessionId)
      if (session) {
        await refreshSessions(session.projectId)
      }
      return sent ?? false
    },

    async stop(sessionId) {
      // Before the turn ends, or its end would send the next one.
      await useFollowUps.getState().pause(sessionId, true)
      await attempt(() => api.sessionsStop(sessionId))
      const session = findSession(get(), sessionId)
      if (session) {
        await refreshSessions(session.projectId)
      }
    },

    async setOptions(sessionId, p) {
      const session = sessionId ? findSession(get(), sessionId) : undefined
      if (!session) {
        set((s) => ({ draft: { ...s.draft, ...p } }))
        return
      }
      const next = {
        model: session.model,
        effort: session.effort,
        permissionMode: session.permissionMode,
        ...p
      }
      await attempt(() =>
        api.sessionsSetOptions(session.id, next.model, next.effort, next.permissionMode)
      )
      await refreshSessions(session.projectId)
    },

    async addProject() {
      const path = await attempt(() => api.projectsPickFolder())
      if (!path) {
        return
      }
      const project = await attempt(() => api.projectsAdd(path))
      if (project) {
        await get().projectAdded(project)
      }
    },

    async projectAdded(project) {
      set((s) => ({
        projects: [...s.projects, project],
        sessions: { ...s.sessions, [project.id]: [] },
        commands: { ...s.commands, [project.id]: [] }
      }))
      await get().open({ kind: 'draft', projectId: project.id })
      toast.success(i18n.t('toast.projectAdded'))
    },

    async newLooseChat() {
      const project = await attempt(() => api.projectsScratch(i18n.t('sidebar.noProject')))
      if (!project) {
        return
      }
      if (!get().projects.some((p) => p.id === project.id)) {
        set((s) => ({
          projects: [...s.projects, project],
          sessions: { ...s.sessions, [project.id]: [] },
          commands: { ...s.commands, [project.id]: [] }
        }))
      }
      get().detachDraft()
      await get().open({ kind: 'draft', projectId: project.id })
    },

    async removeProject(projectId) {
      if ((await attempt(() => api.projectsRemove(projectId).then(() => true))) !== true) {
        return
      }
      useCreating.getState().forget(projectId)
      set((s) => {
        const drop = <T>(r: Record<string, T>) =>
          Object.fromEntries(Object.entries(r).filter(([k]) => k !== projectId))
        const projects = s.projects.filter((p) => p.id !== projectId)
        return {
          projects,
          sessions: drop(s.sessions),
          commands: drop(s.commands),
          layouts: drop(s.layouts),
          sections: drop(s.sections),
          activeProject: s.activeProject === projectId ? (projects[0]?.id ?? null) : s.activeProject
        }
      })
    },

    async renameProject(projectId, name) {
      if (await attempt(() => api.projectsRename(projectId, name).then(() => true))) {
        set((s) => ({
          projects: s.projects.map((p) => (p.id === projectId ? { ...p, name } : p))
        }))
      }
    },

    setProjectPrefs(projectId, change) {
      const projectPrefs = {
        ...get().projectPrefs,
        [projectId]: { ...get().projectPrefs[projectId], ...change }
      }
      set({ projectPrefs })
      saveProjectPrefs(projectPrefs)
    },

    async moveProject(projectId, index) {
      const before = get().projects
      const from = before.findIndex((p) => p.id === projectId)
      if (from === -1 || from === index) {
        return
      }
      const projects = arrayMove(before, from, index)
      set({ projects })
      const saved = await attempt(() =>
        api.projectsReorder(projects.map((p) => p.id)).then(() => true)
      )
      if (!saved) {
        set({ projects: before })
      }
    },

    async chooseFolder(projectId) {
      if (!(await attempt(() => api.projectsSetPath(projectId)))) {
        return
      }
      const projects = await attempt(() => api.projectsList())
      if (projects) {
        set({ projects })
      }
      void get().refreshCounts(projectId)
    },

    async reloadProjects() {
      const projects = await attempt(() => api.projectsList())
      if (projects) {
        set({ projects })
        await Promise.all(projects.map((p) => refreshSessions(p.id)))
      }
    },

    async refreshQueue() {
      const queue = await attempt(() => api.queueList())
      if (queue) {
        set({ queue })
      }
    },

    async queuePrompt(sessionId, text, window, runAfter) {
      const ok = await attempt(() =>
        api.queueAdd(sessionId, text, runAfter + RESET_MARGIN_MS, window)
      )
      await get().refreshQueue()
      return !!ok
    },

    async cancelQueued(id) {
      await attempt(() => api.queueRemove(id))
      await get().refreshQueue()
    },

    async sendQueued(item, now = false) {
      const retry = get().queueRetry[item.id]
      if (!now && retry && Date.now() - retry.failedAt < RETRY_MS) {
        return
      }
      // A click on "Send now" while the runner sends the same item would send it twice.
      if (sendingQueued.has(item.id)) {
        return
      }
      sendingQueued.add(item.id)
      try {
        await sendQueuedOnce(item, retry, now)
      } finally {
        sendingQueued.delete(item.id)
      }
      await get().refreshQueue()
    },

    async continueHere(sessionId, accountId) {
      await summarized(sessionId, () => api.sessionsContinueHere(sessionId, accountId))
    },

    async handOff(sessionId, accountId, model) {
      const projectId = findSession(get(), sessionId)?.projectId
      const next = await summarized(sessionId, () => api.sessionsHandOff(sessionId, accountId))
      // A model picked from another AI's rows goes on the new chat before its first turn.
      if (next && model !== undefined) {
        await get().setOptions(next.id, { model })
      }
      // The old chat now records where it went.
      if (projectId) {
        await refreshSessions(projectId)
      }
    },

    async switchClient(sessionId, accountId, model) {
      const session = findSession(get(), sessionId)
      if (!session) {
        return
      }
      set({ continuing: sessionId })
      await attempt(() => api.sessionsSwitchClient(sessionId, accountId, model))
      set({ continuing: null })
      await refreshSessions(session.projectId)
    },

    async clearChat(sessionId) {
      await attempt(() => api.sessionsClear(sessionId))
      await refreshSessions(findSession(get(), sessionId)?.projectId ?? '')
    },

    async moveChat(sessionId, projectId) {
      const from = findSession(get(), sessionId)?.projectId
      const moved = await attempt(() => api.sessionsMove(sessionId, projectId).then(() => true))
      if (!from || !moved) {
        return
      }
      const shown = focusedContent(get())
      clearEverywhere({ kind: 'session', id: sessionId, view: 'chat' })
      await Promise.all([refreshSessions(from), refreshSessions(projectId)])
      if (shown?.kind === 'session' && shown.id === sessionId) {
        await get().open({ kind: 'session', id: sessionId, view: 'chat' })
      }
    },

    async startCompare(projectId, targets, text) {
      const title = (text.split('\n').find((l) => l.trim()) ?? '').trim().slice(0, 60)
      const made: Session[] = []
      // Another project's state may not be read yet, and without it nobody gets a copy.
      if (!get().git[targetKey({ projectId })]) {
        await get().refreshGit({ projectId })
      }
      for (const { accountId, model } of targets) {
        const account = get().accounts.find((a) => a.id === accountId)
        if (!account) {
          continue
        }
        const session = await attempt(() =>
          api.sessionsCreate({
            projectId,
            accountId,
            client: account.client,
            title,
            model,
            effort: null,
            permissionMode: null,
            // Agents editing one folder would overwrite each other.
            useWorktree: canWorktree(get(), projectId)
          })
        )
        // One that can't start leaves the others to be compared.
        if (session) {
          made.push(session)
        }
      }
      if (made.length < 2) {
        // The first chat (and its worktree) may exist: show it in the list.
        await refreshSessions(projectId)
        return false
      }
      const panes = made.map((x) => ({ kind: 'session' as const, id: x.id, view: 'chat' as const }))
      set((s) => ({
        sessions: { ...s.sessions, [projectId]: [...(s.sessions[projectId] ?? []), ...made] },
        events: { ...s.events, ...Object.fromEntries(made.map((x) => [x.id, []])) },
        compare: { projectId, ids: made.map((x) => x.id) },
        activeProject: projectId,
        screen: 'work'
      }))
      setLayout(projectId, () =>
        // More than three beside each other are too narrow to read.
        panes.length > 3 ? layoutOf(...panes) : columns(...panes)
      )
      await get().sendAll(text)
      return true
    },

    async sendAll(text) {
      const ids = get().compare?.ids ?? []
      await Promise.all(ids.map((id) => get().send({ sessionId: id }, text)))
    },

    async stopAll() {
      const ids = get().compare?.ids ?? []
      await Promise.all(ids.map((id) => get().stop(id)))
    },

    closeCompare() {
      set({ compare: null })
    },

    async keepCompared(id) {
      const { compare } = get()
      if (!compare) {
        return
      }
      const others = compare.ids.filter((x) => x !== id)
      for (const other of others) {
        const session = findSession(get(), other)
        if (session && isBusy(get(), session)) {
          await get().stop(other)
        }
      }
      set({ compare: null })
      for (const other of others) {
        setLayout(compare.projectId, (l) => tabs.closeTab(l, `session:${other}`))
        await get().updateSession(other, { archived: true })
      }
      if (others.every((x) => findSession(get(), x)?.archivedAt)) {
        toast.success(i18n.t('compare.kept', { count: others.length }))
      }
    },

    async addAccount(client, name, color, useDefaultLogin) {
      const account = await attempt(() => api.accountsAdd(client, name, color, useDefaultLogin))
      if (!account) {
        return null
      }
      set((s) => ({
        accounts: [...s.accounts, account],
        status: { ...s.status, [account.id]: 'unknown' },
        usage: { ...s.usage, [account.id]: null }
      }))
      return account
    },

    async updateAccount(id, name, color, icon) {
      if (
        (await attempt(() => api.accountsUpdate(id, name, color, icon).then(() => true))) !== true
      ) {
        return
      }
      set((s) => ({
        accounts: s.accounts.map((a) => (a.id === id ? { ...a, name, color, icon } : a))
      }))
    },

    async removeAccount(id) {
      if ((await attempt(() => api.accountsRemove(id).then(() => true))) !== true) {
        return
      }
      set((s) => ({ accounts: s.accounts.filter((a) => a.id !== id) }))
    },

    async refreshSession(id) {
      const session = findSession(get(), id)
      if (session) {
        await refreshSessions(session.projectId)
      }
    },

    async refreshAccount(id) {
      const [status, usage] = await Promise.all([
        // A provider whose CLI isn't installed has an unknown status, not an error at every launch.
        api.accountsStatus(id).catch((e: ApiError) => {
          if (e?.code !== 'cli.missing') {
            toastError(e)
          }
          return undefined
        }),
        attempt(() => api.usageLatest(id))
      ])
      set((s) => ({
        status: { ...s.status, [id]: status ?? 'unknown' },
        usage: { ...s.usage, [id]: usage ?? null }
      }))
    },

    async refreshGit(target) {
      const key = targetKey(target)
      if (!(key in get().git)) {
        set((s) => ({ git: { ...s.git, [key]: 'loading' } }))
      }
      try {
        const st = await api.gitStatus(target)
        // Read with the status, so nothing offers to make a folder of repositories one.
        const inside =
          st === null && 'projectId' in target && !target.repo
            ? {
                [target.projectId]:
                  (await api.projectsRepos(target.projectId).catch(() => [])) ?? []
              }
            : null
        const stale = statusErrors.delete(key)
        const before = get().git[key]
        const shown = panelTarget(get())
        // A file that changed in the shown chat opens the panel, unless the user closed it.
        const news =
          'sessionId' in target &&
          shown !== null &&
          targetKey(shown) === key &&
          before !== 'loading' &&
          (st?.files.length ?? 0) > (before?.files.length ?? Infinity) &&
          !get().rightPanel &&
          isMain &&
          localStorage.getItem(RIGHT_PANEL_KEY) !== 'false'
        set((s) => {
          const gitOutput = { ...s.gitOutput }
          if (stale) {
            delete gitOutput[key]
          }
          return { git: { ...s.git, [key]: st }, gitOutput, repos: { ...s.repos, ...inside } }
        })
        if (news) {
          showKind('changes')
        }
        await Promise.all(
          repoNames(get(), target).map((repo) => get().refreshGit({ ...target, repo }))
        )
        // A worktree's right-panel counts are its own vs base, read whenever its status is.
        if (
          'sessionId' in target &&
          !target.repo &&
          findSession(get(), target.sessionId)?.worktreePath
        ) {
          const c = await api.gitWorktreeCounts(target.sessionId).catch(() => null)
          set((s) => ({ counts: { ...s.counts, [key]: c ?? null } }))
        }
      } catch (e) {
        statusErrors.add(key)
        // Unknown, not "not a repository": null would offer `git init` for a missing git.
        set((s) => {
          const git = { ...s.git }
          if (git[key] === 'loading') {
            delete git[key]
          }
          return { git, gitOutput: { ...s.gitOutput, [key]: e as ApiError } }
        })
      }
    },

    async refreshCounts(projectId) {
      const ids = projectId ? [projectId] : get().projects.map((p) => p.id)
      await Promise.all(
        ids.map(async (id) => {
          // A sidebar number is not worth an error: unknown shows as nothing.
          const c = await api.gitCounts(id).catch(() => null)
          set((s) => ({ counts: { ...s.counts, [id]: c ?? null } }))
        })
      )
    },

    gitRun: gitAction,

    async initGit(projectId) {
      await gitAction({ projectId }, () => api.gitInit(projectId))
    },

    async writeTitle(sessionId, quiet) {
      const write = () => api.sessionsWriteTitle(sessionId)
      await (quiet ? write().catch(() => {}) : attempt(write))
      const session = findSession(get(), sessionId)
      if (session) {
        await refreshSessions(session.projectId)
      }
    },

    async writeMessage(sessionId, repo) {
      try {
        return await api.gitWriteMessage(sessionId, repo)
      } catch (e) {
        // Stopped from Background tasks: nothing to report.
        if ((e as ApiError).code !== 'task.stopped') {
          const key = targetKey({ sessionId, repo })
          set((s) => ({ gitOutput: { ...s.gitOutput, [key]: e as ApiError } }))
        }
        return null
      }
    },

    async deleteWorktree(sessionId, skipScript = false) {
      const session = findSession(get(), sessionId)
      if (!session || get().deleting[sessionId]) {
        return
      }
      // A handed-off chat shares the worktree: it goes for all of them.
      const sharers = (get().sessions[session.projectId] ?? []).filter(
        (x) => x.id === sessionId || (!!x.worktreePath && x.worktreePath === session.worktreePath)
      )
      const branch = session.branch ?? ''
      // One message from start to end: a big folder takes a while, and a failure can be tried again.
      const id = `delete:${sessionId}`
      set((s) => ({ deleting: { ...s.deleting, [sessionId]: true } }))
      let done: KeptBranch[]
      try {
        const archive = skipScript
          ? { runArchive: false, approvedOnce: null }
          : await useHooks.getState().archiveChoice(sessionId, session.projectId)
        toast.loading(i18n.t('changes.deleting', { branch }), { id })
        done = await archived(session.projectId, archive, () =>
          api.sessionsDeleteWorktree(sessionId, archive)
        )
        toast.dismiss(id)
      } catch (e) {
        const script = (e as ApiError).code === 'hooks.archive_failed'
        toast.error(i18n.t('changes.deleteFailed', { branch }), {
          id,
          description: errorText(e as ApiError),
          duration: Infinity,
          closeButton: true,
          action: {
            label: script ? i18n.t('changes.deleteAnyway') : i18n.t('changes.deleteRetry'),
            onClick: () => void get().deleteWorktree(sessionId, script)
          }
        })
        return
      } finally {
        set((s) => {
          const { [sessionId]: _, ...deleting } = s.deleting
          return { deleting }
        })
      }
      // A team ends with its worktree.
      await Promise.all([refreshSessions(session.projectId), get().refreshTeams()])
      await Promise.all(sharers.map((x) => get().refreshGit({ sessionId: x.id })))
      announceRemoved(1, done)
    },

    async cleanWorktree(sessionId, changes) {
      const projectId = findSession(get(), sessionId)?.projectId
      const kept = await attempt(async () => {
        const archive = await useHooks.getState().archiveChoice(sessionId, projectId ?? '')
        return archived(projectId, archive, () => api.cleanupRemove(sessionId, changes, archive))
      })
      if (kept && projectId) {
        await Promise.all([refreshSessions(projectId), get().refreshTeams()])
      }
      return kept ?? null
    },

    toggleRightPanel() {
      const open = !get().rightPanel
      if (isMain) {
        localStorage.setItem(RIGHT_PANEL_KEY, String(open))
      }
      set({ rightPanel: open })
    },

    openPanelItem(kind) {
      if (kind === 'browser') {
        return get().openBrowser()
      }
      if (kind === 'terminal') {
        const s = get()
        return void (
          s.activeProject && s.openTerminal(s.activeProject, panelTarget(s) ?? undefined)
        )
      }
      editTabs((p) => fill(p, newTab(kind)))
    },

    showPanelItem(kind) {
      showKind(kind)
    },

    selectPanelTab(id) {
      editTabs((p) => ({ ...p, active: id }))
    },

    closePanelTab(id) {
      editTabs((p) => close(p, id))
    },

    movePanelTab(id, index) {
      editTabs(
        (p) => {
          const from = p.tabs.findIndex((t) => t.id === id)
          return from === -1 ? p : { ...p, tabs: arrayMove(p.tabs, from, index) }
        },
        undefined,
        false
      )
    },

    panelShortcut(kind) {
      const s = get()
      if (kind === 'browser' || kind === 'terminal') {
        return showMain(kind)
      }
      if (kind !== 'sidechat' && s.rightPanel && activeTab(s).kind === kind) {
        return s.toggleRightPanel()
      }
      showKind(kind)
    },

    async killTerminal(key) {
      await terminals.kill(key)
    },

    async stopTask(id) {
      await attempt(() => api.tasksStop(id))
    },

    async dismissTask(id) {
      await attempt(() => api.tasksDismiss(id))
    },

    async sendSide(key, options, text, attachments = []) {
      const shown = shownSideChat(get(), key)
      if (shown) {
        return get().send({ sessionId: shown.id }, text, attachments)
      }
      const account = accountOf(get(), options.accountId)
      // A draft or a terminal has no main chat: the side chat starts in the project's folder.
      const main = findSession(get(), key)
      const projectId = main?.projectId ?? key.slice(2)
      if (!account) {
        return false
      }
      const session = await attempt(() =>
        api.sessionsCreate({
          projectId,
          accountId: account.id,
          client: account.client,
          title: draftTitle(text),
          model: options.model,
          effort: options.effort,
          permissionMode: options.permissionMode,
          useWorktree: false,
          parentSessionId: main?.id ?? null
        })
      )
      if (!session) {
        return false
      }
      set((s) => ({
        sessions: { ...s.sessions, [projectId]: [...(s.sessions[projectId] ?? []), session] },
        events: { ...s.events, [session.id]: [] },
        sideChats: { ...s.sideChats, [key]: session.id }
      }))
      return get().send({ sessionId: session.id }, text, attachments)
    },

    newSideChat(key) {
      set((s) => ({ sideChats: { ...s.sideChats, [key]: null } }))
    },

    sideContext(sessionId, accountId) {
      return attempt(() => api.sessionsSideContext(sessionId, accountId))
    },

    async wakeDue(now) {
      const due = Object.values(get().sessions)
        .flat()
        .filter((s) => s.snoozedUntil !== null && s.snoozedUntil <= now)
      for (const s of due) {
        await get().updateSession(s.id, { snoozedUntil: null, unread: true })
        // Not saved: tried again on the next round, and told only then.
        if (findSession(get(), s.id)?.snoozedUntil === null) {
          notify('queued', i18n.t('notify.snoozeOver'), s.title, s)
        }
      }
    },

    async updateSession(sessionId, patch) {
      const session = findSession(get(), sessionId)
      await attempt(() => api.sessionsUpdate(sessionId, patch))
      if (session) {
        await refreshSessions(session.projectId)
      }
    },

    async deleteSession(sessionId, removeWorktree) {
      const session = findSession(get(), sessionId)
      const kept = await attempt(async () => {
        const archive =
          removeWorktree && session?.worktreePath && !session.outside
            ? await useHooks.getState().archiveChoice(sessionId, session.projectId)
            : { runArchive: false, approvedOnce: null }
        return archived(session?.projectId, archive, () =>
          api.sessionsDelete(sessionId, removeWorktree, archive)
        )
      })
      if (!session) {
        return []
      }
      // A tab that showed the chat closes rather than pointing at nothing.
      if (kept) {
        setLayout(session.projectId, (l) =>
          mapTabs(l, (c) => {
            if (c.kind === 'browser' && c.target && 'sessionId' in c.target) {
              if (c.target.sessionId !== sessionId) {
                return c
              }
              // Its pages go with the worktree; without that, they are the project's now.
              return removeWorktree ? null : { ...c, target: { projectId: session.projectId } }
            }
            return c.kind === 'session' && c.id === sessionId ? null : c
          })
        )
      }
      await refreshSessions(session.projectId)
      return kept ?? []
    },

    async deleteSessions(ids, removeWorktrees) {
      const folders = () =>
        new Set(
          Object.values(get().sessions).flatMap((l) =>
            l.map((s) => (s.outside ? '' : (s.worktreePath ?? '')))
          )
        )
      const before = folders()
      const kept: KeptBranch[] = []
      for (const id of ids) {
        kept.push(...(await get().deleteSession(id, removeWorktrees)))
      }
      if (removeWorktrees) {
        // A worktree that another chat still uses is not gone.
        const after = folders()
        announceRemoved([...before].filter((f) => f && !after.has(f)).length, kept)
      }
    },

    async sleep(ids) {
      await Promise.all(
        ids.map((id) => (get().running[`cli:${id}`] ? get().closeCli(id) : get().stop(id)))
      )
    },

    async newChildChat(sessionId) {
      const parent = findSession(get(), sessionId)
      if (!parent) {
        return
      }
      const { projectId } = parent
      const git = get().git[targetKey({ projectId })]
      const branch = parent.branch ?? (git && git !== 'loading' ? git.branch : null)
      set((s) => ({
        draft: {
          ...s.draft,
          useWorktree: true,
          parent: { projectId, sessionId },
          worktree: {
            projectId,
            name: '',
            branch: '',
            base: branch ? `refs/heads/${branch}` : null,
            // A task folder's child works in the same repositories, on the parent's branch.
            ...(parent.repos.length > 0 && {
              repos: Object.fromEntries(
                (get().repos[projectId] ?? []).map(({ name }) => {
                  const on = parent.repos.includes(name)
                  return [name, { on, base: on ? `refs/heads/${branch}` : null }]
                })
              )
            })
          }
        }
      }))
      await get().open({ kind: 'draft', projectId })
    },

    async newChatAt(projectId, { path, name }) {
      set((s) => ({
        draft: {
          ...s.draft,
          useWorktree: null,
          parent: null,
          worktree: { projectId, name: '', branch: '', base: null, at: { path, name } }
        }
      }))
      await get().open({ kind: 'draft', projectId })
    },

    detachDraft() {
      if (get().draft.parent || get().draft.worktree?.at) {
        // Its worktree choice was made for the child chat, or is another tool's worktree.
        set((s) => ({ draft: { ...s.draft, parent: null, useWorktree: null, worktree: null } }))
      }
    },

    async askSide(sessionId, text, attachments) {
      const main = findSession(get(), sessionId)
      // The turn in progress is not in the CLI's conversation yet.
      const before =
        main?.status === 'running' ? sentMessages(get().events[sessionId]).at(-1) : undefined
      const side = await attempt(() =>
        api.sessionsFork(sessionId, false, before, draftTitle(text) || i18n.t('changes.sidechat'))
      )
      if (!side) {
        return false
      }
      listCopy(side)
      set((s) => ({
        events: { ...s.events, [side.id]: [] },
        sideChats: { ...s.sideChats, [sessionId]: side.id }
      }))
      showKind('sidechat')
      return get().send({ sessionId: side.id }, text, attachments)
    },

    async forkSession(sessionId, before) {
      const source = findSession(get(), sessionId)
      const fork = await attempt(() =>
        before ? api.sessionsFork(sessionId, false, before) : api.sessionsFork(sessionId)
      )
      if (!fork) {
        return
      }
      listCopy(fork)
      await get().open({ kind: 'session', id: fork.id, view: 'chat' })
      // A CLI that copied its conversation goes on from it, and a part of a chat brings its own
      // history; any other fork is briefed with a summary in its composer, like a side chat.
      if (before || fork.cliSessionId || (source?.client === 'claude' && source.cliSessionId)) {
        return
      }
      set({ continuing: fork.id })
      const text = await attempt(() => api.sessionsSideContext(fork.id, fork.accountId))
      set((s) => ({
        continuing: null,
        prefill: text ? { ...s.prefill, [fork.id]: text } : s.prefill
      }))
    },

    async continueIn(sessionId, view) {
      const copy = await attempt(() => api.sessionsFork(sessionId, true))
      if (!copy) {
        return
      }
      listCopy(copy)
      await get().open({ kind: 'session', id: copy.id, view: 'chat' })
      if (view === 'cli') {
        await get().openCli(copy.id)
      }
    },

    async restartAgent(sessionId, prompt) {
      const there = windowOf(`session:${sessionId}`)
      if (there) {
        return void (await doIn(there, 'restartAgent', sessionId, prompt))
      }
      await get().closeCli(sessionId)
      await get().openCli(sessionId, prompt)
    },

    async createSection(projectId, name) {
      const made = await attempt(() => api.sectionsCreate(projectId, name))
      await refreshSections(projectId)
      return made
    },

    async renameSection(projectId, id, name) {
      await attempt(() => api.sectionsRename(id, name))
      await refreshSections(projectId)
    },

    async deleteSection(projectId, id) {
      await attempt(() => api.sectionsDelete(id))
      await Promise.all([refreshSections(projectId), refreshSessions(projectId)])
    },

    async openAsChat(sessionId) {
      const side = findSession(get(), sessionId)
      if (!side || !(await attempt(() => api.sessionsOpenAsChat(sessionId).then(() => true)))) {
        return
      }
      // Its main chat shows the newest remaining side chat, or a blank one.
      const parent = side.parentSessionId
      set((s) => {
        const sideChats = { ...s.sideChats }
        if (parent) {
          delete sideChats[parent]
        }
        return { sideChats }
      })
      await refreshSessions(side.projectId)
      const content: TabContent = { kind: 'session', id: sessionId, view: 'chat' }
      if (get().activeProject !== side.projectId) {
        return get().open(content)
      }
      // Beside the focused group, so the main chat stays on screen.
      get().splitTab(content, activeLayout(get()).focus, 'right')
    },

    goOnWith(sessionId, events) {
      patchy.add(sessionId)
      set((s) => ({ events: { ...s.events, [sessionId]: events } }))
    },

    openBrowser(url, from, beside) {
      if (!isMain) {
        return void showIn(MAIN, 'openBrowser', url, from, panelTarget(get()))
      }
      const project = beside && projectOfTarget(beside)
      if (project) {
        set({ activeProject: project, screen: 'work' })
      }
      const id = crypto.randomUUID()
      const opener = groupOf(activeLayout(get()), `browser:${from}`)
      const page = opener?.tabs.find((c) => c.kind === 'browser' && c.id === from)
      const [target, profile] =
        page?.kind === 'browser'
          ? [page.target, page.profile]
          : [beside ?? panelTarget(get()), useBrowserPrefs.getState().profile]
      editActive((l) =>
        openTab(
          l,
          {
            kind: 'browser',
            id,
            url: url ?? null,
            ...(target && { target }),
            ...(profile && profile !== 'default' && { profile })
          },
          opener?.id ?? l.focus
        )
      )
    },

    setBrowserPage(projectId, tabId, page) {
      const layout = get().layouts[projectId]
      if (!layout || !groupOf(layout, `browser:${tabId}`)) {
        return
      }
      setLayout(projectId, (l) =>
        mapTabs(l, (c) => (c.kind === 'browser' && c.id === tabId ? { ...c, ...page } : c))
      )
    },

    moveFiles(target, from, to) {
      // Any chat of the same folder may have opened it.
      mapPanes((c) =>
        c.kind === 'preview' &&
        sameFolder(get(), c.target, target) &&
        (c.path === from || c.path.startsWith(`${from}/`))
          ? to === null
            ? null
            : { ...c, path: to + c.path.slice(from.length) }
          : c
      )
    },

    openPreview(from, file, { markdown = false, changes = false, side = false } = {}) {
      // A repository's file is opened as one of the whole folder.
      const { repo, ...target } = from
      const path = repo ? `${repo}/${file}` : file
      const key = targetKey(target)
      const open = allTabs(activeLayout(get())).find(
        (t) =>
          t.kind === 'preview' &&
          t.path === path &&
          targetKey(t.target) === key &&
          !!t.markdown === markdown
      )
      if (open) {
        return editActive((l) =>
          tabs.activateTab(
            mapTabs(l, (c) => (c === open ? { ...open, changes } : c)),
            tabKey(open)
          )
        )
      }
      const made: TabContent = {
        kind: 'preview',
        id: crypto.randomUUID(),
        target,
        path,
        ...(markdown && { markdown }),
        ...(changes && { changes })
      }
      editActive((l) => (side ? splitWith(l, made, l.focus, 'right') : openTab(l, made)))
    },

    openGraph(target) {
      const key = targetKey(target)
      const open = allTabs(activeLayout(get())).find(
        (t) => t.kind === 'graph' && targetKey(t.target) === key
      )
      editActive((l) =>
        open
          ? tabs.activateTab(l, tabKey(open))
          : openTab(l, { kind: 'graph', id: crypto.randomUUID(), target })
      )
    },

    showPr(target, number) {
      const key = targetKey(target)
      const open = allTabs(activeLayout(get())).find(
        (t) => t.kind === 'pr' && t.number === number && targetKey(t.target) === key
      )
      editActive((l) =>
        open
          ? tabs.activateTab(l, tabKey(open))
          : openTab(l, { kind: 'pr', id: crypto.randomUUID(), target, number })
      )
    },

    showChanges() {
      showKind('changes')
    },

    setScreen(screen) {
      // The rail's pages are the main window's.
      if (!isMain && screen !== 'work' && screen !== 'review') {
        return void showIn(MAIN, 'setScreen', screen)
      }
      set({ screen })
      // Picking a screen leaves the Settings page.
      useSettings.getState().close()
    },

    async openReview(target, path) {
      set({
        screen: 'review',
        review: { target, path: path ?? null, diff: null, conflict: null }
      })
      if (path) {
        return get().selectReviewFile(path)
      }
      await get().refreshGit(target)
      const st = get().git[targetKey(target)]
      // Mid-merge, the conflicted files are what needs looking at first.
      const files = st && st !== 'loading' ? st.files : []
      const first = (files.find((f) => f.code === 'U') ?? files[0])?.path
      if (first) {
        await get().selectReviewFile(first)
      }
    },

    async compareReview(to) {
      const review = get().review
      if (!review) {
        return
      }
      const { target, path } = review
      if (!to) {
        await get().refreshGit(target)
        const st = get().git[targetKey(target)]
        const still = st && st !== 'loading' && st.files.some((f) => f.path === path)
        return get().openReview(target, still && path ? path : undefined)
      }
      const compare = await attempt(async () => {
        const base =
          to === 'start'
            ? await api.reviewStart(target)
            : to === 'reply'
              ? await api.reviewLastReply(target)
              : to.full
        const files = await api.reviewFiles(target, base)
        const name = typeof to === 'string' ? null : to.name
        return { base, name, reply: to === 'reply', files }
      })
      if (!compare || get().review?.target !== target) {
        return
      }
      set({ review: { target, path: null, diff: null, conflict: null, compare } })
      const next = compare.files.find((f) => f.path === path) ?? compare.files[0]
      if (next) {
        await get().selectReviewFile(next.path)
      }
    },

    async reloadReview() {
      const review = get().review
      if (!review?.path || !review.diff) {
        return
      }
      const { target, path, compare } = review
      void get().refreshGit(target)
      const { ignoreSpace } = useReviewView.getState()
      // One that fails shows at the next action; this one nobody asked for.
      const diff = await api.reviewDiff(target, path, compare?.base, ignoreSpace).catch(() => null)
      const now = get().review
      // Unchanged, or another file, or an action's own newer answer: nothing to show.
      if (diff && now?.diff === review.diff && JSON.stringify(diff) !== JSON.stringify(now.diff)) {
        set({ review: { ...now, diff } })
      }
    },

    async selectReviewFile(path) {
      const review = get().review
      if (!review) {
        return
      }
      set({ review: { ...review, path, diff: null, conflict: null } })
      const st = get().git[targetKey(review.target)]
      const conflicted =
        !review.compare &&
        st &&
        st !== 'loading' &&
        st.files.some((f) => f.path === path && f.code === 'U')
      if (conflicted) {
        const conflict = await attempt(() => api.conflictFile(review.target, path))
        if (conflict && get().review?.path === path) {
          set((s) => ({ review: s.review && { ...s.review, conflict } }))
        }
        return
      }
      const diff = await attempt(() =>
        api.reviewDiff(
          review.target,
          path,
          review.compare?.base,
          useReviewView.getState().ignoreSpace
        )
      )
      // Another file, or another comparison, may have been picked meanwhile.
      const now = get().review
      if (diff && now?.path === path && now.compare === review.compare) {
        set((s) => ({ review: s.review && { ...s.review, diff } }))
      }
    },

    closeReview() {
      set({ screen: 'work', review: null })
    },

    async reviewChunk(patch, action) {
      const review = get().review
      if (!review?.path) {
        return
      }
      await gitAction(review.target, () => api.reviewApply(review.target, patch, action))
      await get().selectReviewFile(review.path)
    },

    async reviewWholeFile(undo) {
      const review = get().review
      if (!review?.path) {
        return
      }
      await gitAction(review.target, () => api.reviewFile(review.target, review.path!, undo))
      await get().selectReviewFile(review.path)
    },

    async mergeWorktree(sessionId) {
      const session = findSession(get(), sessionId)
      if (!session) {
        return
      }
      const target = { projectId: session.projectId }
      await landOnce(sessionId, 'merge', async () => {
        let conflicts = false
        const ok = await gitAction({ sessionId }, async () => {
          conflicts = await api.gitMergeWorktree(sessionId)
        })
        if (!ok) {
          return
        }
        await get().refreshGit(target)
        if (conflicts) {
          await get().openReview(target)
        }
      })
    },

    async openPr(sessionId) {
      await landOnce(sessionId, 'pr', async () => {
        let url = ''
        const ok = await gitAction({ sessionId }, async () => {
          url = await api.gitOpenPr(sessionId)
        })
        if (ok) {
          set((s) => ({ prUrls: { ...s.prUrls, [sessionId]: url } }))
        }
        if (ok && url) {
          void attempt(() => api.openLink(url))
        }
      })
    },

    async resolveConflict(index, side) {
      const review = get().review
      if (!review?.path) {
        return
      }
      const path = review.path
      const conflicts = review.conflict?.segments.filter((x) => x.kind === 'conflict') ?? []
      const shown = index === null ? undefined : conflicts[index]
      const seen: [string[], string[]] | null =
        shown?.kind === 'conflict' ? [shown.ours, shown.theirs] : null
      await gitAction(review.target, () =>
        api.conflictResolve(review.target, path, index, seen, side)
      )
      await get().selectReviewFile(path)
    },

    async restartConflicts() {
      const review = get().review
      if (!review?.path) {
        return
      }
      const path = review.path
      await gitAction(review.target, () => api.conflictRestart(review.target, path))
      await get().selectReviewFile(path)
    },

    async markResolved() {
      const review = get().review
      if (!review?.path) {
        return
      }
      const path = review.path
      await gitAction(review.target, () => api.conflictMarkResolved(review.target, path))
      await get().selectReviewFile(path)
    },

    async endMerge(target, abort) {
      if ((await gitAction(target, () => api.gitMergeEnd(target, abort))) && get().review) {
        get().closeReview()
      }
    }
  }
})

/** Whether `b` differs from `a` only by its last streamed text piece growing. */
function onlyTextGrew(a: TimedEvent[] | undefined, b: TimedEvent[] | undefined): boolean {
  if (!a || !b || a.length !== b.length || a.length === 0) {
    return false
  }
  const n = a.length
  // The store joins pieces in place, so every earlier entry is the same object.
  return (
    ['text_delta', 'thinking'].includes(a[n - 1].event.type) &&
    a[n - 1].event.type === b[n - 1].event.type &&
    (n < 2 || a[n - 2] === b[n - 2])
  )
}

/**
 * The whole app state, like `useApp()`, but a reply streaming in a session
 * not in `watch` does not redraw the caller. For views that read many fields
 * but only the events of the sessions they show; a reply streams many
 * changes a second, and a plain `useApp()` redraws on every one.
 */
export function useAppQuiet(watch: readonly string[]): ReturnType<typeof useApp.getState> {
  const kept = useRef<ReturnType<typeof useApp.getState> | null>(null)
  return useApp((s) => {
    const prev = kept.current
    if (prev && quietChange(prev, s, watch)) {
      return prev
    }
    kept.current = s
    return s
  })
}

/** Whether `next` differs from `prev` only by text streaming in unwatched sessions. */
function quietChange(prev: State, next: State, watch: readonly string[]): boolean {
  for (const key of Object.keys(next) as (keyof State)[]) {
    if (key !== 'events' && !Object.is(prev[key], next[key])) {
      return false
    }
  }
  if (prev.events === next.events) {
    return true
  }
  const ids = new Set([...Object.keys(prev.events), ...Object.keys(next.events)])
  for (const id of ids) {
    const a = prev.events[id]
    const b = next.events[id]
    if (a === b) {
      continue
    }
    if (watch.includes(id) || !onlyTextGrew(a, b)) {
      return false
    }
  }
  return true
}
