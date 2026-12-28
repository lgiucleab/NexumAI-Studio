/**
 * Typed wrappers over the backend's Tauri commands (src-tauri/src/commands.rs).
 * Types and schemas are generated from the Rust serde types (`bindings.ts`,
 * `bindings.zod.ts`); every reply is checked against its schema. Every rejection
 * is an `ApiError` whose `code` is translated with `t(\`errors.${code}\`)`.
 */
import type { Channel, InvokeArgs, InvokeOptions } from '@tauri-apps/api/core'
import { invoke } from '@tauri-apps/api/core'
import { z } from 'zod'
import * as s from './bindings.zod'
import { none, parsed, rawBytes } from './ipc'
import type {
  AgentUpdate,
  Automation,
  AutomationRun,
  AutomationSetup,
  BotCode,
  BotRow,
  Diagnostics,
  FoundUpdate,
  HostAccount,
  HostPort,
  MachinePlan,
  WslDistro,
  HostRow,
  BotSetup,
  BotTexts,
  Board,
  Integration,
  Issue,
  IssueChoice,
  IssuePage,
  IssueSource,
  CleanupRules,
  CleanupView,
  KeptBranch,
  OtherWorktree,
  ProjectRepo,
  Removal,
  Worktree,
  HookSettings,
  Branch,
  HooksView,
  RunPlan,
  CreationProgress,
  Account,
  AccountStatus,
  AgentInfo,
  AppLink,
  BranchPr,
  MergeMethod,
  PrStack,
  StackParent,
  NewPr,
  PrAction,
  PrPage,
  PrInfo,
  PushMode,
  Remote,
  AwakeMode,
  AwakeStatus,
  MenuNode,
  AppIcon,
  Policy,
  PortScan,
  Resources,
  Room,
  AccountUsage,
  AgentEdit,
  Blame,
  Draft,
  FileDraft,
  KeptDraft,
  Writer,
  KernelCommand,
  KernelFrame,
  KernelStart,
  Python,
  FileEntry,
  SearchHow,
  AgentEvent,
  BrowserDevice,
  BrowserDownloadAction,
  BrowserEngine,
  BrowserProfile,
  ChromeProfile,
  ImportFile,
  ImportReport,
  BrowserLogin,
  BrowserLoginInput,
  Filled,
  LoginAnswer,
  LoginSettings,
  LoginsImported,
  ImportSite,
  ImportSource,
  BrowserFound,
  DesignStep,
  DesignView,
  ApiError,
  ClientCheck,
  ClientKind,
  ConflictFile,
  Continued,
  DeviceInfo,
  DiffCounts,
  EditorInfo,
  CommitDetails,
  ComparedFile,
  Graph,
  GraphAction,
  GraphOutcome,
  FileDiff,
  RefHit,
  GitStatus,
  GoalStep,
  ItemsPage,
  JoinState,
  MarketAction,
  MarketDetails,
  Marketplace,
  MergePair,
  ModelList,
  OldChat,
  PendingDevice,
  PermissionDecision,
  PlanAnswer,
  PhoneStatus,
  PonytailBand,
  Profile,
  Project,
  PtyMessage,
  FollowUp,
  QueueItem,
  McpAction,
  McpAppRequest,
  McpAppView,
  McpServers,
  RewindCheck,
  RunResult,
  CommandInput,
  SavedCommand,
  TerminalTheme,
  ThemeSource,
  SearchHit,
  SearchMatch,
  Section,
  Session,
  SharedCopied,
  SharedStatus,
  SidebarSection,
  SpeechModel,
  BackChat,
  KeptTerminal,
  Work,
  StoredLayout,
  StoredMessage,
  SyncStatus,
  SyncedPlugin,
  Task,
  Team,
  TeamRole,
  TelemetryEvent,
  TelemetryStatus,
  TerminalAction,
  LiveState,
  UsageSnapshot,
  BrowserPageKey,
  KeysFile,
  View,
  McpPlace,
  McpSetup,
  SharedServer,
  CommandStatus,
  Worker,
  ThemePlugin,
  SkillLink,
  SkillPreview
} from './bindings'

export type {
  AgentUpdate,
  Diagnostics,
  Automation,
  AutomationRun,
  AutomationRunStatus,
  AutomationSetup,
  BotCode,
  BotRow,
  HostAccount,
  HostPort,
  MachinePlan,
  WslDistro,
  HostRow,
  BotSetup,
  BotTexts,
  BotState,
  Board,
  BoardCard,
  Integration,
  Issue,
  IssueChoice,
  IssuePage,
  IssueSource,
  CleanupRules,
  CleanupView,
  KeptBranch,
  ProjectCleanup,
  OtherWorktree,
  ProjectRepo,
  RepoSettings,
  Removal,
  Rule,
  Worktree,
  Branch,
  HookKind,
  HookSettings,
  HooksView,
  RunPlan,
  CreationProgress,
  CreationStep,
  SetupPolicy,
  CommandSource,
  Account,
  LineCount,
  AppLink,
  BranchPr,
  CheckRun,
  MergeMethod,
  PrStack,
  StackEntry,
  StackParent,
  NewPr,
  PrAction,
  PrComment,
  PrPage,
  PrThread,
  PrVerdict,
  Reaction,
  PrInfo,
  PushMode,
  Remote,
  AwakeMode,
  AwakeStatus,
  MenuNode,
  NativeRole,
  Port,
  AppIcon,
  Policy,
  PortScan,
  Resources,
  Room,
  AccountStatus,
  AgentInfo,
  AccountUsage,
  AgentEdit,
  Blame,
  FileDraft,
  KeptDraft,
  Writer,
  KernelCommand,
  KernelFrame,
  KernelStart,
  Python,
  FileEntry,
  FormatSettings,
  SearchHow,
  AgentEvent,
  ApiError,
  AttachmentRef,
  BrowserDevice,
  BrowserDownload,
  BrowserDownloadAction,
  BrowserEngine,
  DesignElement,
  DesignRect,
  DesignStep,
  DesignView,
  BrowserFound,
  BrowserKey,
  BrowserProfile,
  ChromeProfile,
  ImportFile,
  ImportReport,
  BrowserLogin,
  BrowserLoginInput,
  Filled,
  LoginAnswer,
  LoginOffer,
  LoginSettings,
  LoginsImported,
  ImportSite,
  ImportSource,
  BrowserReport,
  BrowserTag,
  BrowserTitle,
  CatalogInfo,
  ChangedFile,
  ClientCheck,
  ClientKind,
  ConflictFile,
  DeviceInfo,
  DiffCounts,
  DiffLine,
  CommitDetails,
  ComparedFile,
  Graph,
  GraphAction,
  GraphCommit,
  GraphOutcome,
  GraphRef,
  FileDiff,
  RefHit,
  GitStatus,
  GoalStep,
  HandOver,
  Hunk,
  InstallFlow,
  InstallMethod,
  ItemState,
  ItemsPage,
  JoinState,
  MarketAction,
  MarketDetails,
  MarketItem,
  Marketplace,
  MergePair,
  ModelList,
  OldChat,
  PendingDevice,
  PermissionDecision,
  PlanAnswer,
  PhoneInfo,
  PhoneStatus,
  PonytailBand,
  Popularity,
  Profile,
  Project,
  PtyMessage,
  FollowUp,
  QueueItem,
  McpAction,
  McpAppRequest,
  McpAppView,
  McpServer,
  RewindCheck,
  RunResult,
  CommandInput,
  SavedCommand,
  TerminalTheme,
  ThemeSource,
  SearchHit,
  SearchMatch,
  Section,
  Segment,
  Session,
  SharedStatus,
  ShownCommand,
  SidebarSection,
  SpeechModel,
  BackChat,
  KeptTerminal,
  Work,
  StoredLayout,
  StoredMessage,
  SyncStatus,
  SyncedPlugin,
  Task,
  TaskKind,
  Team,
  TeamRole,
  TelemetryEvent,
  TelemetryStatus,
  TerminalAction,
  TopEntry,
  UsageInfo,
  LiveState,
  LongWindow,
  WindowKind,
  UsageSnapshot,
  BrowserPageKey,
  KeysFile,
  Verb,
  View,
  ConnectorHealth,
  McpPlace,
  McpSetup,
  SharedServer,
  CommandStatus,
  Worker,
  ThemePlugin,
  PluginTheme,
  SkillLink,
  SkillPreview
} from './bindings'

/** Every code the backend sends (mirrors `ERROR_CODES` in commands.rs). */
export const ERROR_CODES = [
  'keys.failed',
  'ports.changed',
  'resources.failed',
  'window.open',
  'window.icon',
  'ssh.address',
  'ssh.exists',
  'ssh.unknown',
  'ssh.changed',
  'ssh.auth',
  'ssh.locked',
  'ssh.config',
  'ssh.refused',
  'ssh.unreachable',
  'ssh.helper',
  'ssh.unsupported',
  'ssh.download',
  'ssh.away',
  'ssh.folder',
  'ssh.account',
  'ssh.in_use',
  'ssh.port',
  'ssh.stopped',
  'ssh.machine',
  'ssh.machine_left',
  'sound.failed',
  'session.already_answered',
  'phone.sign_in',
  'phone.unreachable',
  'teams.invalid',
  'skills.changed',
  'skills.exists',
  'skills.files',
  'skills.gone',
  'skills.link',
  'skills.sign_in',
  'skills.too_big',
  'skills.too_many',
  'skills.unfit',
  'themes.address',
  'themes.fetch',
  'themes.none',
  'project.exists',
  'project.name',
  'drafts.full',
  'storage.key_unavailable',
  'storage.wrong_key',
  'storage.newer',
  'storage.full',
  'storage.sql',
  'storage.io',
  'account.in_use',
  'session.not_found',
  'session.busy',
  'cli.missing',
  'cli.failed',
  'cli.too_old',
  'cli.not_allowed',
  'git.missing',
  'git.not_repo',
  'git.failed',
  'git.timeout',
  'git.empty_message',
  'git.no_changes',
  'market.invalid_id',
  'market.unsupported',
  'market.command_changed',
  'market.needs_confirmation',
  'market.mixed_providers',
  'market.catalog_failed',
  'market.cli_failed',
  'sync.signed_out',
  'sync.disabled',
  'sync.network',
  'sync.untrusted',
  'sync.wiped',
  'sync.removed',
  'sync.server',
  'sync.storage_full',
  'sync.sign_in_failed',
  'sync.cancelled',
  'sync.account_deleted',
  'sync.wrong_recovery_key',
  'sync.code_mismatch',
  'command.bad_icon',
  'command.bad_path',
  'file.private',
  'file.failed',
  'editor.not_found',
  'editor.failed',
  'task.stopped',
  'automation.invalid',
  'automation.timer',
  'bot.invalid',
  'bot.offline',
  'bot.refused',
  'bot.taken',
  'bot.token',
  'bot.webhook',
  'cli.install',
  'issues.no_glab',
  'issues.signed_out',
  'issues.refused',
  'issues.offline',
  'issues.address',
  'shared.not_claude',
  'shared.same_folder',
  'shared.copy_failed',
  'profile.invalid_photo'
] as const

/**
 * A chat-menu change (`sessions::SessionPatch`): absent keys stay as they
 * are; for `sectionId`, `nestParentId`, `snoozedUntil` and `activityClearedAt`, null clears.
 */
export type SessionPatch = {
  title?: string
  pinned?: boolean
  unread?: boolean
  /** True archives the chat now; false brings it back. */
  archived?: boolean
  /** Puts the chat away until then (Unix ms); null wakes it. */
  snoozedUntil?: number | null
  sectionId?: string | null
  nestParentId?: string | null
  keepAwake?: boolean
  /** Activity's clear cutoff (Unix ms); null = nothing cleared. Synced. */
  activityClearedAt?: number | null
  /** The linked issue or pull request's address; null unlinks it. This device only. */
  link?: string | null
}

/** What a new session needs. */
export type NewSession = {
  projectId: string
  accountId: string
  client: ClientKind
  title: string
  model: string | null
  effort: string | null
  permissionMode: string | null
  /** Work in a new git worktree on its own `nexum/` branch. */
  useWorktree?: boolean
  /** With `useWorktree`: its new branch's name (absent = made from the title). */
  branch?: string
  /** With `useWorktree`: what the branch starts from (a full ref or a commit id; null = the project's default). */
  base?: string | null
  /** With `useWorktree`, in a folder of several repositories: those it needs (none = the project's usual ones). */
  repos?: { name: string; base: string | null }[]
  /** With `useWorktree`: the SSH host to work on, whose account it uses (none = this computer). */
  host?: string
  /** Without `useWorktree`: a worktree another tool made, to work in. */
  worktreePath?: string
  /** The issue or pull request it is about (a web address). */
  link?: string | null
  /** The chat it starts nested under. */
  nestParentId?: string | null
  /** Makes a side chat of this main chat (its folder, Plan mode by default). */
  parentSessionId?: string | null
}

/** A message on a terminal channel (base64 bytes, or the exit code). */

/** Turns any rejection into an `ApiError`. */
function toApiError(e: unknown): ApiError {
  if (typeof e === 'object' && e !== null && 'code' in e && 'message' in e) {
    return e as ApiError
  }
  return { code: 'unknown', message: String(e) }
}

/** Calls a command and checks its reply against `schema`; every failure is an `ApiError`. */
async function call<T>(
  command: string,
  schema: z.ZodType<T>,
  args?: InvokeArgs,
  options?: InvokeOptions
): Promise<T> {
  let reply: unknown
  try {
    reply = await invoke<unknown>(command, args, options)
  } catch (e) {
    throw toApiError(e)
  }
  return parsed(command, schema, reply)
}

/** Resolves if the backend opened its database; rejects with the reason otherwise. */
export const appStatus = () => call<void>('app_status', none)

export const accountsList = () => call<Account[]>('accounts_list', z.array(s.accountSchema))
export const accountsAdd = (
  client: ClientKind,
  name: string,
  color: string,
  useDefaultLogin: boolean
) => call<Account>('accounts_add', s.accountSchema, { client, name, color, useDefaultLogin })
export const accountsUpdate = (id: string, name: string, color: string, icon: string | null) =>
  call<void>('accounts_update', none, { id, name, color, icon })
/** Compares `source`'s shared config items with every other Claude account. */
export const sharedConfigStatus = (source: string) =>
  call<SharedStatus>('shared_config_status', s.sharedStatusSchema, { source })
/** Copies `items` from `source` to `targets`, backing up what it replaces. */
export const sharedConfigCopy = (source: string, targets: string[], items: string[]) =>
  call<SharedCopied>('shared_config_copy', s.sharedCopiedSchema, { source, targets, items })
export const accountsRemove = (id: string) => call<void>('accounts_remove', none, { id })
/** The account's sign-in status; `null` when its CLI cannot tell (Gemini, OpenCode). */
export const accountsStatus = (id: string) =>
  call<AccountStatus | null>('accounts_status', s.accountStatusSchema.nullable(), { id })
/** The models the account's CLI offers now; null when it only says so in a chat. */
export const accountsModels = (id: string) =>
  call<ModelList | null>('accounts_models', s.modelListSchema.nullable(), { id })
/** Checks one CLI on this device; `update` also asks how an installed one is updated. */
export const clientsCheck = (client: ClientKind, update = false) =>
  call<ClientCheck>('clients_check', s.clientCheckSchema, { client, update })
/** Every agent CLI Nexum knows, and what this device has of it. */
export const agentsList = () => call<AgentInfo[]>('agents_list', z.array(s.agentInfoSchema))
/** Updates the agents that aren't running and have a command for it; says how each went. */
export const agentsUpdate = () => call<AgentUpdate[]>('agents_update', z.array(s.agentUpdateSchema))
/** The app's version, the system, and the last days' problems from the app's own log. */
export const diagnostics = () => call<Diagnostics>('diagnostics', s.diagnosticsSchema)
/** The crash that ended the last run, given once: `<file>:<line> <message>`. */
export const crashTake = () => call<string | null>('crash_take', z.string().nullable())
/** Opens the folder of the app's logs. */
export const logsOpen = () => call<void>('logs_open', none)
/** Looks for a newer version of the app, with `test` among the test versions too. */
export const updateCheck = (test: boolean) =>
  call<FoundUpdate | null>('update_check', s.foundUpdateSchema.nullable(), { test })
/** Installs the CLI in a terminal with the method Rust picks; returns the PTY id. */
export const clientsInstall = (
  client: ClientKind,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>
) => call<string>('clients_install', z.string(), { client, cols, rows, onOutput })
/** Starts the account's CLI login in a terminal; returns the PTY id. */
export const accountsLogin = (
  id: string,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>
) => call<string>('accounts_login', z.string(), { id, cols, rows, onOutput })
/** Signs a Claude account of this computer in through the browser; false when it did not finish. */
export const accountsSignIn = (id: string) => call<boolean>('accounts_sign_in', z.boolean(), { id })
/** Stops that sign-in, if one waits. */
export const accountsSignInStop = (id: string) => call<void>('accounts_sign_in_stop', none, { id })

export const projectsList = () => call<Project[]>('projects_list', z.array(s.projectSchema))
export const projectsAdd = (path: string) =>
  call<Project>('projects_add', s.projectSchema, { path })
/** Copies the repository at `link` into a new folder of `parent`, as a project. */
export const projectsClone = (parent: string, link: string) =>
  call<Project>('projects_clone', s.projectSchema, { parent, link })
/** Makes an empty folder called `name` in `parent`, as a project. */
export const projectsCreate = (parent: string, name: string) =>
  call<Project>('projects_create', s.projectSchema, { parent, name })
/** Shows `count` on the dock or taskbar icon; `null` clears it (Windows shows none). */
export const appSetIcon = (icon: AppIcon) => call<void>('app_set_icon', none, { icon })
/** Shows a count on the dock or taskbar icon. */
export const appSetBadge = (count: number | null) => call<void>('app_set_badge', none, { count })
/** Keeps the computer awake by `mode` (and the screen when `screen`); returns what is held now. */
export const keepAwakeSet = (mode: AwakeMode, screen: boolean) =>
  call<AwakeStatus>('keep_awake_set', s.awakeStatusSchema, { mode, screen })
/** The shortcuts the user changed (`keybindings.json`). */
export const keysRead = () => call<KeysFile>('keys_read', s.keysFileSchema)
/** Saves them. */
export const keysWrite = (keys: KeysFile['keys']) => call<void>('keys_write', none, { keys })
/** Opens the file in the system's editor. */
export const keysOpen = () => call<void>('keys_open', none)
/** Tells the Browser's pages which keys are Nexum's. */
export const browserKeys = (keys: BrowserPageKey[]) => call<void>('browser_keys', none, { keys })
/** Replaces the macOS menu bar with `menu` (already translated). */
export const appMenuSet = (menu: MenuNode[]) => call<null>('app_menu_set', z.null(), { menu })
/** Shows the icon beside the clock with `menu`, with a dot when a chat waits; null takes it away. */
export const traySet = (menu: MenuNode[] | null, dot: boolean) =>
  call<void>('tray_set', none, { menu, dot })
/** Hides the main window; false when there is no icon to bring it back. */
export const trayHide = () => call<boolean>('tray_hide', z.boolean())
/** Whether the app opens when the user signs in to the computer. */
export const loginStart = () => call<boolean>('login_start', z.boolean())
/** Changes that. */
export const loginStartSet = (on: boolean) => call<void>('login_start_set', none, { on })
/** What the user's organization decided for this computer. */
export const policyGet = () => call<Policy>('policy_get', s.policySchema)
/** What the app, each chat and each terminal use of this computer. */
export const resourcesRead = () => call<Resources>('resources_read', s.resourcesSchema)
/** What disk and memory have left; `target`: the folder in use. */
export const resourcesRoom = (target: GitTarget | null) =>
  call<Room>('resources_room', s.roomSchema, { ...target })

/** Every listening TCP port on this computer, each with its project when it has one. */
export const portsScan = () => call<PortScan>('ports_scan', s.portScanSchema)
/** Ends the project's program `pid` that listens on `port`, with everything it started. */
export const portsStop = (port: number, pid: number) =>
  call<void>('ports_stop', none, { port, pid })
/** Zooms the interface to Orca's zoom `level` (-3 to 5, 0 is 100%); returns the level used. */
export const uiSetZoom = (level: number) => call<number>('ui_set_zoom', z.number(), { level })

/** What Settings → Sync and privacy shows: the choice, whether it can send here, and the install id. */
export const telemetryStatus = () =>
  call<TelemetryStatus>('telemetry_status', s.telemetryStatusSchema)
/** Turns "Share anonymous usage data" on or off. */
export const telemetrySet = (enabled: boolean) =>
  call<TelemetryStatus>('telemetry_set', s.telemetryStatusSchema, { enabled })
/** Makes a new random install id. */
export const telemetryResetId = () =>
  call<TelemetryStatus>('telemetry_reset_id', s.telemetryStatusSchema)
/** Records an event only the interface sees (sent only if the user turned usage data on). */
export const telemetryTrack = (event: TelemetryEvent) =>
  call<void>('telemetry_track', none, { event })

/** The code editors installed on this machine. */
export const listEditors = () => call<EditorInfo[]>('editors_list', z.array(s.editorInfoSchema))

/** Opens a session's worktree or a project's folder in the editor `editorId`, on `path` (relative to it) if given. */
export const openInEditor = (target: GitTarget, editorId: string, path?: string) =>
  call<void>('editor_open', none, { ...target, editorId, path })

export const projectsRemove = (id: string) => call<void>('projects_remove', none, { id })
/** Saves the sidebar's project order (synced). */
/** The repositories in a project's folder; none when it is a repository itself. */
export const projectsRepos = (projectId: string) =>
  call<ProjectRepo[]>('projects_repos', z.array(s.projectRepoSchema), { projectId })
/** Where chats without a project go, made the first time and then called `name`. */
export const projectsScratch = (name: string) =>
  call<Project>('projects_scratch', s.projectSchema, { name })
export const projectsReorder = (ids: string[]) => call<void>('projects_reorder', none, { ids })
export const projectsRename = (id: string, name: string) =>
  call<void>('projects_rename', none, { id, name })

export const sessionsList = (projectId: string) =>
  call<Session[]>('sessions_list', z.array(s.sessionSchema), { projectId })
/**
 * Whether to run the project's archive script before a worktree goes: `approvedOnce` is
 * the hash a "Run once" approved (anything else needs the project's trust).
 */
export type ArchiveChoice = { runArchive: boolean; approvedOnce: string | null }
/** What a deletion returns: the branches kept for their unmerged commits. */
const kept = z.array(s.keptBranchSchema)
/**
 * Removes a session's worktree, uncommitted work included, after the archive script. Returns
 * its branch when that was kept.
 */
export const sessionsDeleteWorktree = (id: string, archive: ArchiveChoice) =>
  call<KeptBranch[]>('sessions_delete_worktree', kept, { id, ...archive })
/** The app's cleanup rules and what they removed. */
export const cleanupGet = () => call<CleanupView>('cleanup_get', s.cleanupViewSchema)
export const cleanupSave = (rules: CleanupRules) => call<void>('cleanup_save', none, { rules })
/** A project's worktrees (null = every project's) and which of `rules` would remove each. */
export const cleanupScan = (projectId: string | null, rules: CleanupRules) =>
  call<Worktree[]>('cleanup_scan', z.array(s.worktreeSchema), { projectId, rules })
/** The bytes a chat's worktree takes. */
export const cleanupSize = (sessionId: string) =>
  call<number>('cleanup_size', z.number(), { sessionId })
/** Removes a chat's worktree and archives its chats; `changes`: its uncommitted work may go. */
export const cleanupRemove = (sessionId: string, changes: boolean, archive: ArchiveChoice) =>
  call<KeptBranch[]>('cleanup_remove', kept, { sessionId, changes, ...archive })
/**
 * Of these chats, those that would lose work that exists nowhere else if they were deleted with
 * their worktrees, with how many changes (null = git can't tell).
 */
export const cleanupLosing = (ids: string[]) =>
  call<[string, number | null][]>(
    'cleanup_losing',
    z.array(z.tuple([z.string(), z.number().nullable()])),
    { ids }
  )
/** Dictation's speech models, and which are on this computer. */
export const speechModels = () => call<SpeechModel[]>('speech_models', z.array(s.speechModelSchema))
/** Downloads a speech model, telling `onProgress` the bytes so far; false when it was stopped. */
export const speechDownload = (id: string, onProgress: Channel<number>) =>
  call<boolean>('speech_download', z.boolean(), { id, onProgress })
/** Stops a speech model's download. */
export const speechStop = (id: string) => call<void>('speech_stop', none, { id })
/** Deletes a speech model. */
export const speechDelete = (id: string) => call<void>('speech_delete', none, { id })
/** Loads a speech model ahead of the first words. */
export const speechLoad = (id: string, language: string) =>
  call<void>('speech_load', none, { id, language })
/** The words in some speech (base64 of mono 16-bit PCM at `rate`). */
export const speechTranscribe = (id: string, language: string, rate: number, audio: string) =>
  call<string>('speech_transcribe', z.string(), { id, language, rate, audio })
/** Runs the cleanup rules now; returns what they removed. */
export const cleanupRun = () => call<Removal[]>('cleanup_run', z.array(s.removalSchema))
/** Deletes kept branches with their commits. */
export const branchesDelete = (branches: KeptBranch[]) =>
  call<void>('branches_delete', none, { branches })
export const sessionsCreate = (session: NewSession) =>
  call<Session>('sessions_create', s.sessionSchema, { new: session })
/** `sessionsCreate` with a new worktree, telling `onProgress` how far it is; `key` cancels it. */
export const sessionsCreateWorktree = (
  session: NewSession,
  key: string,
  onProgress: Channel<CreationProgress>
) => call<Session>('sessions_create_worktree', s.sessionSchema, { new: session, key, onProgress })
/** The project's worktrees that Nexum didn't make. */
export const projectsOtherWorktrees = (projectId: string) =>
  call<OtherWorktree[]>('projects_other_worktrees', z.array(s.otherWorktreeSchema), { projectId })
/** Stops the creation `key` and clears away what it made. */
export const sessionsCreateCancel = (key: string) =>
  call<void>('sessions_create_cancel', none, { key })
export const sessionsMessages = (id: string) =>
  call<StoredMessage[]>('sessions_messages', z.array(s.storedMessageSchema), { id })
/** Sends a message; the session's live events arrive on `onEvent`. */
/** Phone control's state. */
export const phoneStatus = () => call<PhoneStatus>('phone_status', s.phoneStatusSchema)
/** Shows a code that pairs the next phone (needs the Nexum account). */
export const phoneAdd = () => call<PhoneStatus>('phone_add', s.phoneStatusSchema)
/** Lets the phone that waits on `id` read and answer the chats. */
export const phoneAllow = (id: number) =>
  call<PhoneStatus>('phone_allow', s.phoneStatusSchema, { id })
/** Removes phone `id`, or voids the code on screen; that phone must pair again. */
export const phoneRemove = (id: number) =>
  call<PhoneStatus>('phone_remove', s.phoneStatusSchema, { id })
/** Tells the phones that have this chat open whether it is being written in here. */
export const phoneTyping = (id: string, on: boolean) => call<void>('phone_typing', none, { id, on })

/** Sessions whose conversation text mentions `query` (newest match first). */
export const messagesSearch = (query: string) =>
  call<SearchHit[]>('messages_search', z.array(s.searchHitSchema), { query })
/** The chats that were working when the app last ended; told once. */
export const sessionsCutOff = () => call<string[]>('sessions_cut_off', z.array(z.string()))
/**
 * The chats whose agent went on while the app was closed, taken up again; null while the
 * background program is slow to start: worth asking again. With `host`, those on that SSH host;
 * null when it is not connected.
 */
export const sessionsBack = (on: boolean, host: string | null = null) =>
  call<BackChat[] | null>('sessions_back', z.array(s.backChatSchema).nullable(), { on, host })
/** Runs `action` on a chat's MCP servers and lists them; null = its CLI isn't running. */
export const sessionsMcp = (id: string, action: McpAction) =>
  call<McpServers | null>('sessions_mcp', s.mcpServersSchema.nullable(), { id, action })
/** Makes an MCP App's page ready for its frame; null = it isn't on this device. */
export const mcpAppOpen = (file: string, dark: boolean) =>
  call<McpAppView | null>('mcp_app_open', s.mcpAppViewSchema.nullable(), { file, dark })
/** Runs what an MCP App asked of its server; the user has allowed it. */
export const sessionsMcpApp = (id: string, server: string, request: McpAppRequest) =>
  call('sessions_mcp_app', z.record(z.string(), z.unknown()), { id, server, request })
/** A file to attach: one picked from disk, or bytes that were pasted or dropped. */
export type AttachmentSource = { path: string } | { name: string; bytes: number[] }
export const sessionsSend = (
  id: string,
  text: string,
  attachments: AttachmentSource[],
  onEvent: Channel<AgentEvent>
) => call<void>('sessions_send', none, { id, text, attachments, onEvent })
/**
 * Saves pasted or dropped bytes for sending; returns the staged path. The bytes
 * go as the raw request body: a JSON number array stalls on a large PDF.
 */
export const attachmentsStage = (name: string, bytes: Uint8Array) =>
  call<string>('attachments_stage', z.string(), bytes, {
    headers: { 'x-name': encodeURIComponent(name) }
  })
/**
 * Copies a file dropped or pasted on a terminal into the drop folder; returns
 * the copy's path. The bytes go as the raw request body, like attachmentsStage.
 * For the terminal of a chat on a host (`sessionId`), the copy is made there.
 */
export const terminalDropStage = (name: string, bytes: Uint8Array, sessionId?: string) =>
  call<string>('terminal_drop_stage', z.string(), bytes, {
    headers: {
      'x-name': encodeURIComponent(name),
      ...(sessionId ? { 'x-session': sessionId } : {})
    }
  })
/** Opens the OS file picker for attachments; empty when cancelled. */
export const attachmentsPick = () => call<string[]>('attachments_pick', z.array(z.string()))
/** Whether a picked file stays where it is, for the agent to open there. */
export const attachmentsInPlace = (path: string) =>
  call<boolean>('attachments_in_place', z.boolean(), { path })
/** A saved attachment's bytes (only files in Nexum's attachments folder). */
export const attachmentsRead = (path: string) =>
  call<ArrayBuffer>('attachments_read', rawBytes, { path })
export const sessionsAnswerPermission = (
  id: string,
  requestId: string,
  decision: PermissionDecision
) => call<void>('sessions_answer_permission', none, { id, requestId, decision })
/** Answers what the agent asked: one list per question, empty for a skipped one. */
export const sessionsAnswerQuestion = (id: string, requestId: string, answers: string[][]) =>
  call<void>('sessions_answer_question', none, { id, requestId, answers })
/** Answers the agent's plan. */
export const sessionsAnswerPlan = (id: string, requestId: string, answer: PlanAnswer) =>
  call<void>('sessions_answer_plan', none, { id, requestId, answer })
/** Lets the user save `text` as a Markdown file; false when they cancelled. */
export const textSave = (name: string, text: string) =>
  call<boolean>('text_save', z.boolean(), { name, text })
export const sessionsStop = (id: string) => call<void>('sessions_stop', none, { id })
/** Ends the agents idle for `minutes`; the next message to each starts it again. */
export const sessionsStopIdle = (minutes: number) =>
  call<void>('sessions_stop_idle', none, { minutes })
/** Changes start-up options; a running CLI is stopped and resumes on the next message. */
export const sessionsSetOptions = (
  id: string,
  model: string | null,
  effort: string | null,
  permissionMode: string | null
) => call<void>('sessions_set_options', none, { id, model, effort, permissionMode })

/** The account's latest usage reading, or null before any turn. */
export const usageLatest = (accountId: string) =>
  call<UsageSnapshot | null>('usage_latest', s.usageSnapshotSchema.nullable(), { accountId })
/** Asks the account's provider for its limits now; `force`: the user clicked. */
export const usageLive = (accountId: string, force: boolean) =>
  call<LiveState>('usage_live', s.liveStateSchema, { accountId, force })
/** Forgets what was read for live usage (it was turned off). */
export const usageLiveForget = () => call<void>('usage_live_forget', none)
/** Every account's recent readings and its turn cost since `since` (ms). */
export const usageHistory = (since: number) =>
  call<AccountUsage[]>('usage_history', z.array(s.accountUsageSchema), { since })
/** Which limit window a queued prompt waits for. */
export type QueueWindow = 'five_hour' | 'seven_day'
/** Every follow-up waiting in a chat's queue. */
export const followUpsList = () => call<FollowUp[]>('follow_ups_list', z.array(s.followUpSchema))
/** Queues a message until the chat's turn ends. */
export const followUpsAdd = (sessionId: string, text: string, attachments: AttachmentSource[]) =>
  call<FollowUp>('follow_ups_add', s.followUpSchema, { sessionId, text, attachments })
/** Changes a waiting message; a file it already had is named by its copy's path. */
export const followUpsUpdate = (id: string, text: string, attachments: AttachmentSource[]) =>
  call<void>('follow_ups_update', none, { id, text, attachments })
export const followUpsRemove = (id: string) => call<void>('follow_ups_remove', none, { id })
/** Puts a chat's waiting messages in the order of `ids`. */
export const followUpsReorder = (sessionId: string, ids: string[]) =>
  call<void>('follow_ups_reorder', none, { sessionId, ids })
export const followUpsPause = (sessionId: string, paused: boolean) =>
  call<void>('follow_ups_pause', none, { sessionId, paused })
/** Sends waiting messages as one; the chat's events stream to `onEvent`. */
export const followUpsSend = (sessionId: string, ids: string[], onEvent: Channel<AgentEvent>) =>
  call<void>('follow_ups_send', none, { sessionId, ids, onEvent })

export const queueList = () => call<QueueItem[]>('queue_list', z.array(s.queueItemSchema))
export const queueAdd = (
  sessionId: string,
  prompt: string,
  runAfter: number,
  window: QueueWindow
) => call<QueueItem>('queue_add', s.queueItemSchema, { sessionId, prompt, runAfter, window })
export const queueRemove = (id: string) => call<void>('queue_remove', none, { id })
/** Shows an OS notification. */
export const notify = (title: string, body: string, sound: boolean, open: unknown = null) =>
  call<void>('notify', none, { title, body, sound, open })
/** Asks for a sound file; null when none was picked. */
export const soundPick = () => call<string | null>('sound_pick', z.string().nullable())
/** The bytes of a sound file picked before. */
export const soundRead = (path: string) => call<ArrayBuffer>('sound_read', rawBytes, { path })
/** True if this device may send the item (exactly one device wins). */
export const queueClaim = (id: string) => call<boolean>('queue_claim', z.boolean(), { id })
export const tasksList = () => call<Task[]>('tasks_list', z.array(s.taskSchema))
/** Stops a running one-shot (its CLI's process tree is killed). */
export const tasksStop = (id: string) => call<void>('tasks_stop', none, { id })
/** Removes a finished task's row. */
export const tasksDismiss = (id: string) => call<void>('tasks_dismiss', none, { id })
/** Opens the OS folder picker; null when cancelled. */
export const projectsPickFolder = () =>
  call<string | null>('projects_pick_folder', z.string().nullable())
/** Picks this device's folder for a synced project; false = cancelled. */
export const projectsSetPath = (id: string) =>
  call<boolean>('projects_set_path', z.boolean(), { id })
/** "Continue here": a new session plus its first message (a summary of `sessionId`). */
export const sessionsContinueHere = (sessionId: string, accountId: string) =>
  call<Continued>('sessions_continue_here', s.continuedSchema, { sessionId, accountId })
/** Hands a session to another account (any CLI): a new session with a summary to send. */
export const sessionsHandOff = (sessionId: string, accountId: string) =>
  call<Continued>('sessions_hand_off', s.continuedSchema, { sessionId, accountId })
/** "Ask about this chat": a summary of main chat `sessionId` made by `accountId`'s CLI. */
export const sessionsSideContext = (sessionId: string, accountId: string) =>
  call<string>('sessions_side_context', z.string(), { sessionId, accountId })
/** Has the chat's title written from its messages, unless it is renamed meanwhile. */
export const sessionsWriteTitle = (sessionId: string) =>
  call<void>('sessions_write_title', none, { sessionId })
/** Picks who writes titles, commit messages, pull requests and summaries; null = the chat's own CLI. */
export const sessionsSetWriter = (writer: Writer | null) =>
  call<void>('sessions_set_writer', none, { writer })
/** "Open as chat": a side chat becomes an ordinary chat. */
export const sessionsOpenAsChat = (id: string) => call<void>('sessions_open_as_chat', none, { id })
/** A chat-menu change: rename, pin, unread, archive, section, nest, keep awake. */
export const sessionsUpdate = (id: string, patch: SessionPatch) =>
  call<void>('sessions_update', none, { id, patch })
/** Deletes a chat and its messages (stops its CLI); optionally its own worktree, after the archive script. */
export const sessionsDelete = (id: string, removeWorktree: boolean, archive: ArchiveChoice) =>
  call<KeptBranch[]>('sessions_delete', kept, { id, removeWorktree, ...archive })

/** A linked issue or pull request's title, from the user's gh or glab; null = unknown. */
export const linkTitleOf = (projectId: string, url: string) =>
  call<string | null>('link_title', z.string().nullable(), { projectId, url })
/** The branches a new worktree of the project can start from, newest first. */
export const gitBranches = (projectId: string, repo?: string, host?: string) =>
  call<Branch[]>('git_branches', z.array(s.branchSchema), { projectId, repo, host })
/** A project's worktree hooks: settings, its repo file and what is approved. */
export const hooksGet = (projectId: string) =>
  call<HooksView>('hooks_get', s.hooksViewSchema, { projectId })
/** Saves a project's hook settings (approvals are kept). */
export const hooksSave = (projectId: string, settings: HookSettings) =>
  call<void>('hooks_save', none, { projectId, settings })
/** Approves one repo-file script content (`hash`), or the project's file for good (`always`). */
export const hooksApprove = (projectId: string, hash: string | null, always: boolean) =>
  call<void>('hooks_approve', none, { projectId, hash, always })
/** Forgets every approval of a project's repo file. */
export const hooksRevoke = (projectId: string) => call<void>('hooks_revoke', none, { projectId })
/** Writes the project's own scripts and shared paths into it, for the team; the files written. */
export const hooksShare = (projectId: string) =>
  call<string[]>('hooks_share', z.array(z.string()), { projectId })
/** What setup would run in a new worktree session, if anything. */
export const hooksSetupPlan = (sessionId: string) =>
  call<RunPlan | null>('hooks_setup_plan', s.runPlanSchema.nullable(), { sessionId })
/** What the archive script would run before a session's worktree goes, if anything. */
export const hooksArchivePlan = (sessionId: string) =>
  call<RunPlan | null>('hooks_archive_plan', s.runPlanSchema.nullable(), { sessionId })
/** Runs a worktree session's setup script in a terminal; returns the PTY id. */
export const hooksRunSetup = (
  sessionId: string,
  approvedOnce: string | null,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>
) => call<string>('hooks_run_setup', z.string(), { sessionId, approvedOnce, cols, rows, onOutput })
/** "Fork": a new chat that starts with this chat's conversation. */
/** Forks a chat; `exact` fails when its CLI can't copy the conversation. */
/** What `rewindRun` on the chat's sent message number `index` would do to the files. */
export const rewindCheck = (sessionId: string, index: number, text: string) =>
  call<RewindCheck>('rewind_check', s.rewindCheckSchema, { sessionId, index, text })
/** Takes the chat back to just before that message; returns the paths of its attachments. */
export const rewindRun = (sessionId: string, index: number, text: string, files: boolean) =>
  call<string[]>('rewind_run', z.array(z.string()), { sessionId, index, text, files })
/** Undoes the chat's last rewind, until another message is sent. */
export const rewindUndo = (sessionId: string) => call<void>('rewind_undo', none, { sessionId })
/** A sent message: its number among the chat's sent ones (from 0), and its text. */
export type SentAt = [index: number, text: string]
/** A new chat that goes on from this one's conversation: up to just before the sent message
 * `before`, if given. `side`: a side chat with that title, blank but knowing this chat. */
export const sessionsFork = (id: string, exact = false, before?: SentAt, side?: string) =>
  call<Session>('sessions_fork', s.sessionSchema, {
    id,
    exact,
    before: before ?? null,
    side: side ?? null
  })
/** A project's sidebar sections, in order. */
export const sectionsList = (projectId: string) =>
  call<SidebarSection[]>('sections_list', z.array(s.sidebarSectionSchema), { projectId })
export const sectionsCreate = (projectId: string, name: string) =>
  call<SidebarSection>('sections_create', s.sidebarSectionSchema, { projectId, name })
export const sectionsRename = (id: string, name: string) =>
  call<void>('sections_rename', none, { id, name })
/** Deletes a section; its chats go back to the project. */
export const sectionsDelete = (id: string) => call<void>('sections_delete', none, { id })

/**
 * Opens the user's shell in a terminal, in the target's folder (a session's
 * worktree, else the project's; home with none); returns the PTY id.
 */
export const ptyOpenShell = (
  target: GitTarget | null,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>,
  /** It remembers only the commands typed in `target`. */
  ownHistory = false,
  /** What shows it, when it shall go on while the app is closed (`terminals/kept.ts`). */
  tab: string | null = null
) =>
  call<string>('pty_open_shell', z.string(), { ...target, ownHistory, cols, rows, onOutput, tab })

/** Opens the session in the CLI view (the interactive CLI in a PTY); returns the PTY id. */
export const sessionsOpenCli = (
  id: string,
  prompt: string | null,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>,
  tab: string | null
) => call<string>('sessions_open_cli', z.string(), { id, prompt, cols, rows, onOutput, tab })
/** The session's CLI view went on while the app was closed: `ptyId` is its terminal. */
export const sessionsCliBack = (id: string, ptyId: string) =>
  call<void>('sessions_cli_back', none, { id, ptyId })
/** Goes on with another account of the same CLI; `left`: percent of its limit left, to show. */
export const sessionsSwitchAccount = (id: string, accountId: string, left: number | null) =>
  call<void>('sessions_switch_account', none, { id, accountId, left })
/** Goes on with another agent in the same chat, which reads the chat's text first. */
export const sessionsSwitchClient = (id: string, accountId: string, model: string | null) =>
  call<void>('sessions_switch_client', none, { id, accountId, model })
/** "/clear": the agent forgets the chat; its messages stay. */
export const sessionsClear = (id: string) => call<void>('sessions_clear', none, { id })
/** Pauses, goes on with or removes the goal a chat's agent works towards by itself. */
export const sessionsGoal = (id: string, step: GoalStep) =>
  call<void>('sessions_goal', none, { id, step })
/** The chats the user had with Claude Code or Codex outside this app, the last used first. */
export const importScan = () => call<OldChat[]>('import_scan', z.array(s.oldChatSchema))
/** Brings one of them in; its folder becomes a project if none has it. */
export const importChat = (accountId: string, id: string) =>
  call<void>('import_chat', none, { accountId, id })
/** Moves a chat to another project; its files stay where they are. */
export const sessionsMove = (id: string, projectId: string) =>
  call<void>('sessions_move', none, { id, projectId })
/** The usage limit a chat open as a terminal stopped at since then (Unix ms), if it did. */
export const sessionsCliLimit = (id: string, since: number) =>
  call<AgentEvent | null>('sessions_cli_limit', s.agentEventSchema.nullable(), { id, since })
/** Marks the CLI view closed so the chat can send again. */
export const sessionsCloseCli = (id: string) => call<void>('sessions_close_cli', none, { id })

/** A project's quick commands, or those of every project (null). */
export const commandsList = (projectId: string | null) =>
  call<SavedCommand[]>('commands_list', z.array(s.savedCommandSchema), { projectId })
/** Saves a new quick command (`id` null), or changes one. */
export const commandsSave = (id: string | null, input: CommandInput) =>
  call<SavedCommand>('commands_save', s.savedCommandSchema, { id, input })
export const commandsRemove = (id: string) => call<void>('commands_remove', none, { id })
/** Runs a saved command through the user's shell; returns the PTY id. */
export const commandsRun = (
  id: string,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>,
  /** As in `ptyOpenShell`. */
  tab: string | null = null
) => call<string>('commands_run', z.string(), { id, cols, rows, onOutput, tab })

export const layoutsGet = (projectId: string) =>
  call<StoredLayout | null>('layouts_get', s.storedLayoutSchema.nullable(), { projectId })
export const layoutsSave = (layout: StoredLayout) => call<void>('layouts_save', none, { layout })
/** What a chunk's patch does. */
export type ChunkAction = 'keep' | 'unkeep' | 'undo'
/** Which folder a git command works in: a session's, or a project's own. */
export type GitTarget = ({ sessionId: string } | { projectId: string }) & {
  /** One repository of a folder that holds several (a task folder), by its path in it. */
  repo?: string
}
/** The folder's git state; null when it is not a repository. */
export const gitStatus = (target: GitTarget) =>
  call<GitStatus | null>('git_status', s.gitStatusSchema.nullable(), target)
/** A project file's text for the right panel's preview (at most 1 MiB, UTF-8 only). */
export const filesRead = (target: GitTarget, path: string) =>
  call<string>('files_read', z.string(), { ...target, path })
/** Saves a project file; with `expected`, only while the file still holds that (`file.changed`). */
export const filesSave = (target: GitTarget, path: string, text: string, expected: string | null) =>
  call<void>('files_save', none, { ...target, path, text, expected })
/** A file's unsaved text kept from before, if any. */
export const filesDraft = (target: GitTarget, path: string) =>
  call<FileDraft | null>('files_draft', s.fileDraftSchema.nullable(), { ...target, path })
/** Keeps a file's unsaved text, or forgets it (null). */
/** What is in a folder of the project ('' is its own). */
export const filesList = (target: GitTarget, folder: string) =>
  call<FileEntry[]>('files_list', z.array(s.fileEntrySchema), { ...target, folder })
/** Makes an empty file, or a folder. */
export const filesCreate = (target: GitTarget, path: string, folder: boolean) =>
  call<void>('files_create', none, { ...target, path, folder })
/** Renames or moves a file or folder, never over another one. */
export const filesRename = (target: GitTarget, path: string, to: string) =>
  call<void>('files_rename', none, { ...target, path, to })
/** Copies a file or folder beside itself; the copy's path. */
export const filesDuplicate = (target: GitTarget, path: string) =>
  call<string>('files_duplicate', z.string(), { ...target, path })
/** Moves a file or folder to the system's Trash. */
export const filesTrash = (target: GitTarget, path: string) =>
  call<void>('files_trash', none, { ...target, path })
/** Shows a file or folder in the system's file manager. */
export const filesReveal = (target: GitTarget, path: string) =>
  call<void>('files_reveal', none, { ...target, path })
/** Copies a file dropped from outside into a folder; its path. The bytes go as the raw body. */
export const filesImport = (target: GitTarget, folder: string, name: string, bytes: Uint8Array) => {
  const { sessionId, projectId }: { sessionId?: string; projectId?: string } = { ...target }
  return call<string>('files_import', z.string(), bytes, {
    headers: {
      'x-name': encodeURIComponent(name),
      'x-folder': encodeURIComponent(folder),
      ...(sessionId ? { 'x-session': sessionId } : {}),
      ...(projectId ? { 'x-project': projectId } : {})
    }
  })
}
/** Who last changed each line of the file on disk; null outside git. */
export const filesBlame = (target: GitTarget, path: string) =>
  call<Blame | null>('files_blame', s.blameSchema.nullable(), { ...target, path })
/** `text` formatted by the project's own command; null when there is nothing to do. */
export const filesFormat = (target: GitTarget, path: string, text: string) =>
  call<string | null>('files_format', z.string().nullable(), { ...target, path, text })
export const filesKeepDraft = (target: GitTarget, path: string, draft: FileDraft | null) =>
  call<void>('files_keep_draft', none, { ...target, path, draft })
/** What every message box held and was not sent; its files may be sent again. */
export const draftsList = () => call<Draft[]>('drafts_list', z.array(s.draftSchema))
/** Keeps what the box of a chat, or of a project's new chat, holds; nothing forgets it. */
export const draftsSave = (target: GitTarget, text: string, files: string[]) =>
  call<void>('drafts_save', none, { ...target, text, files })
/** The messages put aside with ⌘S, the newest first. */
export const draftsKept = () => call<KeptDraft[]>('drafts_kept', z.array(s.keptDraftSchema))
/** Puts a message aside; refused when there are too many. */
export const draftsKeep = (projectId: string, text: string, files: string[]) =>
  call<void>('drafts_keep', none, { projectId, text, files })
/** Forgets a message put aside. */
export const draftsForget = (id: number) => call<void>('drafts_forget', none, { id })
/** A project image's bytes (for a Markdown preview); refused for any other file. */
export const filesReadImage = (target: GitTarget, path: string) =>
  call<ArrayBuffer>('files_read_image', rawBytes, { ...target, path })
/** A project PDF's bytes (for the file panel's viewer); refused for any other file. */
export const filesReadPdf = (target: GitTarget, path: string) =>
  call<ArrayBuffer>('files_read_pdf', rawBytes, { ...target, path })

/** A project's sound, video, or table (CSV) or notebook too big to edit, as bytes. */
export const filesReadData = (target: GitTarget, path: string) =>
  call<ArrayBuffer>('files_read_data', rawBytes, { ...target, path })
/** The Pythons that could run a notebook; the project's own come first and aren't run for this. */
export const notebookPythons = (target: GitTarget, path: string) =>
  call<Python[]>('notebook_pythons', z.array(s.pythonSchema), { ...target, path })
/** Lets the user choose a Python file; null when they cancel. */
export const notebookPickPython = () =>
  call<Python | null>('notebook_pick_python', s.pythonSchema.nullable())
/** Installs `ipykernel` in a Python (downloads it from PyPI). */
export const notebookInstall = (python: string) => call<void>('notebook_install', none, { python })
/** Makes `.venv` in the project, with `ipykernel` in it. */
export const notebookMakeEnv = (target: GitTarget, python: string) =>
  call<Python>('notebook_make_env', s.pythonSchema, { ...target, python })
/** Starts a notebook's kernel; `onFrame` hears what it says from then on. */
export const notebookStart = (
  target: GitTarget,
  path: string,
  python: string,
  onFrame: Channel<KernelFrame>
) => call<KernelStart>('notebook_start', s.kernelStartSchema, { ...target, path, python, onFrame })
/** Runs code in a kernel, or interrupts it. */
export const notebookSend = (id: string, command: KernelCommand) =>
  call<void>('notebook_send', none, { id, command })
/** Closes a kernel. */
export const notebookStop = (id: string) => call<void>('notebook_stop', none, { id })
/** Project files for the composer's `@` picker; null when not a repository. */
export const gitFiles = (target: GitTarget, ignored = false) =>
  call<string[] | null>('git_files', z.array(z.string()).nullable(), { ...target, ignored })
export const gitCounts = (projectId: string) =>
  call<DiffCounts | null>('git_counts', s.diffCountsSchema.nullable(), { projectId })
/** Lines a worktree session changed since it left the project folder's branch. */
export const gitWorktreeCounts = (sessionId: string) =>
  call<DiffCounts | null>('git_worktree_counts', s.diffCountsSchema.nullable(), { sessionId })
/** A file's changes; since commit `base` when given. */
export const reviewDiff = (target: GitTarget, path: string, base?: string, ignoreSpace = false) =>
  call<FileDiff>('review_diff', s.fileDiffSchema, { ...target, path, base, ignoreSpace })
/** The commit where the branch started: from `base`, else from where a new one would go. */
export const reviewStart = (target: GitTarget, base?: string) =>
  call<string>('review_start', z.string(), { ...target, base })
/** The changes agents made to a file, the newest first. */
export const reviewEdits = (target: GitTarget, path: string) =>
  call<AgentEdit[]>('review_edits', z.array(s.agentEditSchema), { ...target, path })
/** A pull request with its conversation, review threads and files. */
export const scmPrPage = (target: GitTarget, number: number) =>
  call<PrPage>('scm_pr_page', s.prPageSchema, { ...target, number })
/** Comments, answers, resolves, reacts or merges; the user pressed the button for it. */
export const scmPrAct = (target: GitTarget, number: number, action: PrAction) =>
  call<void>('scm_pr_act', none, { ...target, number, action })
/** Branches, tags and commits to compare with. */
export const reviewRefs = (target: GitTarget, query: string) =>
  call<RefHit[]>('review_refs', z.array(s.refHitSchema), { ...target, query })
/** The snapshot from before a chat's last message, to compare with. */
export const reviewLastReply = (target: GitTarget) =>
  call<string>('review_last_reply', z.string(), target)
/** The files that differ from `base`. */
export const reviewFiles = (target: GitTarget, base: string) =>
  call<ComparedFile[]>('review_files', z.array(s.comparedFileSchema), { ...target, base })
/** A changed file's whole text, or what is staged of it; null when it has none. */
export const reviewText = (target: GitTarget, path: string, kept: boolean) =>
  call<string | null>('review_text', z.string().nullable(), { ...target, path, kept })
/** A changed picture before (at `base`, else the last commit) or now; empty when not there. */
export const reviewPicture = (target: GitTarget, path: string, before: boolean, base?: string) =>
  call<ArrayBuffer>('review_picture', rawBytes, { ...target, path, before, base })
/** The latest `count` commits: of every branch, or the one checked out. */
export const graphLog = (target: GitTarget, all: boolean, count: number) =>
  call<Graph>('graph_log', s.graphSchema, { ...target, all, count })
/** What one commit says and changes. */
export const graphDetails = (target: GitTarget, id: string) =>
  call<CommitDetails>('graph_details', s.commitDetailsSchema, { ...target, id })
/** Checks a commit out, starts a branch there, cherry-picks or reverts it. */
export const graphAct = (target: GitTarget, id: string, action: GraphAction) =>
  call<GraphOutcome>('graph_act', s.graphOutcomeSchema, { ...target, id, action })
export const reviewApply = (target: GitTarget, patch: string, action: ChunkAction) =>
  call<void>('review_apply', none, { ...target, patch, action })
/** Keeps a whole file, or undoes it (`undo`: back to HEAD, or deleted if new). */
export const reviewFile = (target: GitTarget, path: string, undo: boolean) =>
  call<void>('review_file', none, { ...target, path, undo })
export type Side = 'ours' | 'theirs' | 'both'
/** Source Control: stages, unstages or discards (unstaged side; untracked deleted) chosen paths. */
export const scmPaths = (op: 'stage' | 'unstage' | 'discard', target: GitTarget, paths: string[]) =>
  call<void>(`scm_${op}`, none, { ...target, paths })
/** Commits the staged side, or amends the last commit (empty message: keeps its message). */
export const scmCommit = (target: GitTarget, message: string, amend: boolean) =>
  call<void>('scm_commit', none, { ...target, message, amend })
export const scmPush = (target: GitTarget, mode: PushMode) =>
  call<void>('scm_push', none, { ...target, mode })
/** Makes a repository on GitHub for a project without a remote, and pushes to it. */
export const scmPublish = (target: GitTarget, name: string, isPrivate: boolean) =>
  call<void>('scm_publish', none, { ...target, name, private: isPrivate })
/** Pull, fast-forward, fetch or sync (fetch, pull, push). */
export const scmRemote = (target: GitTarget, op: Remote) =>
  call<void>('scm_remote', none, { ...target, op })
/** The branch's PR through gh; null when none, or gh is missing or signed out. */
export const scmPrInfo = (target: GitTarget) =>
  call<PrInfo | null>('scm_pr_info', s.prInfoSchema.nullable(), target)
/** The repository's open pull requests, by branch. */
export const scmOpenPrs = (target: GitTarget) =>
  call<BranchPr[]>('scm_open_prs', z.array(s.branchPrSchema), target)
/** The link the app was opened with, once (`links.rs`). */
export const linkTake = () => call<AppLink | null>('link_take', s.appLinkSchema.nullable())
/** The end of a failed check's log; `url` is its GitHub Actions job's page. */
export const scmCheckLog = (target: GitTarget, url: string) =>
  call<string>('scm_check_log', z.string(), { ...target, url })
/** Runs a GitHub Actions job again. */
export const scmCheckRerun = (target: GitTarget, url: string) =>
  call<void>('scm_check_rerun', none, { ...target, url })
/** The stack a pull request is in; null when in none, or GitHub has none here. */
export const scmStack = (target: GitTarget, number: number) =>
  call<PrStack | null>('scm_stack', s.prStackSchema.nullable(), { ...target, number })
/** The pull request a new one into `base` can go on top of. */
export const scmStackParent = (target: GitTarget, base: string) =>
  call<StackParent | null>('scm_stack_parent', s.stackParentSchema.nullable(), { ...target, base })
/** Puts pull request `child` on top of `parent`. */
export const scmStackAdd = (target: GitTarget, parent: number, child: number) =>
  call<void>('scm_stack_add', none, { ...target, parent, child })
/** Merges a stack up to pull request `number`; false when GitHub is still at it. */
export const scmStackMerge = (
  target: GitTarget,
  number: number,
  queue: boolean,
  method: MergeMethod
) => call<boolean>('scm_stack_merge', z.boolean(), { ...target, number, queue, method })
/** The base a new PR proposes. */
export const scmPrBase = (target: GitTarget) => call<string>('scm_pr_base', z.string(), target)
/** Pushes and opens a PR; its URL. */
export const scmPrCreate = (target: GitTarget, pr: NewPr) =>
  call<string>('scm_pr_create', z.string(), { ...target, pr })
/** A PR title (first line) and description, from the session's CLI. */
export const scmWritePr = (sessionId: string, base: string, repo?: string) =>
  call<string>('scm_write_pr', z.string(), { sessionId, base, repo })
/** Merges a session's worktree branch into the project folder; true on conflicts. */
export const gitMergeWorktree = (sessionId: string) =>
  call<boolean>('git_merge_worktree', z.boolean(), { sessionId })
/** Pushes a session's worktree branch and opens a PR with gh; the PR's URL. */
export const gitOpenPr = (sessionId: string) =>
  call<string>('git_open_pr', z.string(), { sessionId })
/** Commits (abort false) or aborts the merge in progress. */
export const gitMergeEnd = (target: GitTarget, abort: boolean) =>
  call<void>('git_merge_end', none, { ...target, abort })
export const conflictFile = (target: GitTarget, path: string) =>
  call<ConflictFile>('conflict_file', s.conflictFileSchema, { ...target, path })
/**
 * Resolves conflict `index` with `side`; `index` null resolves the whole
 * file. `seen` is [ours, theirs] as shown: a conflict that changed is refused.
 */
export const conflictResolve = (
  target: GitTarget,
  path: string,
  index: number | null,
  seen: [string[], string[]] | null,
  side: Side
) => call<void>('conflict_resolve', none, { ...target, path, index, seen, side })
/** Marks a conflicted file resolved as it is now. */
export const conflictMarkResolved = (target: GitTarget, path: string) =>
  call<void>('conflict_mark_resolved', none, { ...target, path })
export const conflictRestart = (target: GitTarget, path: string) =>
  call<void>('conflict_restart', none, { ...target, path })
/** Opens an https link in the browser. */
export const openLink = (url: string) => call<void>('open_link', none, { url })
/** Where a browser page sits: its tab's content area, in CSS pixels of the window. */
export type BrowserRect = { x: number; y: number; width: number; height: number }
/**
 * Loads `url` in the page of `project`'s browser tab `tab`, creating its view over
 * `rect` the first time. The page's reports carry both back.
 */
export const browserOpen = (page: {
  url: string
  rect: BrowserRect
  project: string
  tab: string
  profile: string
  engine: BrowserEngine
  device: BrowserDevice | null
}) => call<void>('browser_open', none, page)
/** Loads a browser tab's page again as `device`'s browser (null: this computer's). */
export const browserDevice = (tab: string, device: BrowserDevice | null) =>
  call<void>('browser_device', none, { tab, device })
/** The installed font families, sorted (font field suggestions). */
export const systemFonts = () => call<string[]>('system_fonts', z.array(z.string()))
/** The terminal colors Ghostty or Warp use on this computer. */
export const terminalThemesFind = (source: ThemeSource) =>
  call<TerminalTheme[]>('terminal_themes_find', z.array(s.terminalThemeSchema), { source })
/** What sharing an account's skill would send. */
export const skillPreview = (accountId: string, id: string) =>
  call<SkillPreview>('skill_preview', s.skillPreviewSchema, { accountId, id })
/** Puts the skill, as shown (`digest`), behind a new link anyone can read. */
export const skillShare = (accountId: string, id: string, digest: string) =>
  call<SkillLink>('skill_share', s.skillLinkSchema, { accountId, id, digest })
/** The signed-in user's skill links. */
export const skillLinks = () => call<SkillLink[]>('skill_links', z.array(s.skillLinkSchema))
/** Takes a link back. */
export const skillUnshare = (id: string) => call<void>('skill_unshare', none, { id })
/** The skill behind a link, to look at first. */
export const skillLinkRead = (link: string) =>
  call<SkillPreview>('skill_link_read', s.skillPreviewSchema, { link })
/** Adds it, as shown (`digest`), to an account. */
export const skillLinkAdd = (accountId: string, link: string, digest: string) =>
  call<void>('skill_link_add', none, { accountId, link, digest })
/** The themes of the plugin at an https address or in a folder; only its colors are read. */
export const themePluginRead = (source: string) =>
  call<ThemePlugin>('theme_plugin_read', s.themePluginSchema, { source })
/** The themes in a file the user picked: one the app saved, or a VS Code theme. */
export const themeFileRead = (name: string, text: string) =>
  call<ThemePlugin>('theme_file_read', s.themePluginSchema, { name, text })
/** The colors in a file the user picked; null when it has none. */
export const terminalThemesRead = (name: string, text: string) =>
  call<TerminalTheme | null>('terminal_themes_read', s.terminalThemeSchema.nullable(), {
    name,
    text
  })
/** The engines this build has, System first. */
export const browserEngines = () =>
  call<BrowserEngine[]>('browser_engines', z.array(s.browserEngineSchema))
/** Moves a browser tab's page over `rect` and shows it. */
export const browserBounds = (tab: string, rect: BrowserRect) =>
  call<void>('browser_bounds', none, { tab, rect })
/** Hides a browser tab's page. */
export const browserHide = (tab: string) => call<void>('browser_hide', none, { tab })
/** What `browserGo` asks of a page. */
export type BrowserAction = 'back' | 'forward' | 'reload' | 'hard_reload' | 'devtools'
/** Back, forward, a reload, or the developer tools, in a browser tab's page. */
export const browserGo = (tab: string, action: BrowserAction) =>
  call<void>('browser_go', none, { tab, action })
/** Zooms a browser tab's page to `percent`. */
export const browserZoom = (tab: string, percent: number) =>
  call<void>('browser_zoom', none, { tab, percent })
/** Marks every `query` in a page and goes to hit `at` (from 0), or the first in view; '' clears. */
export const browserFind = (tab: string, query: string, at: number | null) =>
  call<BrowserFound>('browser_find', s.browserFoundSchema, { tab, query, at })
/** Does a step of Design Mode in a page: what is picked, or null while the page can't answer. */
export const browserDesign = (tab: string, step: DesignStep, seen: number | null, pins: string[]) =>
  call<DesignView | null>('browser_design', s.designViewSchema.nullable(), {
    tab,
    step,
    seen,
    pins
  })
/** A PNG of what a page shows. */
export const browserPicture = (tab: string) =>
  call<ArrayBuffer>('browser_picture', rawBytes, { tab })
/** Cancels, opens, shows in its folder or takes off the list a page's download. */
export const browserDownload = (id: number, action: BrowserDownloadAction) =>
  call<void>('browser_download', none, { id, action })
/** The Browser's profiles, the default first. */
export const browserProfiles = () =>
  call<BrowserProfile[]>('browser_profiles', z.array(s.browserProfileSchema))
/** Adds a profile called `name`. */
export const browserProfileAdd = (name: string) =>
  call<BrowserProfile>('browser_profile_add', s.browserProfileSchema, { name })
/** Removes a profile and its cookies; its pages close. */
export const browserProfileRemove = (id: string) =>
  call<void>('browser_profile_remove', none, { id })
/** Signs out of every site in a profile. */
export const browserProfileClear = (id: string) => call<void>('browser_profile_clear', none, { id })
/** The Chrome profiles whose cookies can be imported; none where Chrome's can't be read. */
export const browserImportSources = () =>
  call<ChromeProfile[]>('browser_import_sources', z.array(s.chromeProfileSchema))
/** The sites Chrome profile `dir` has cookies of, the most first. */
export const browserImportSites = (dir: string) =>
  call<ImportSite[]>('browser_import_sites', z.array(s.importSiteSchema), { dir })
/** Lets the user pick a cookie file; null if they cancelled. */
export const browserImportFile = () =>
  call<ImportFile | null>('browser_import_file', s.importFileSchema.nullable())
/** Copies the cookies of `sites` into `profile`; from Chrome, macOS asks the user first. */
export const browserImport = (profile: string, source: ImportSource, sites: string[]) =>
  call<ImportReport>('browser_import', s.importReportSchema, { profile, source, sites })
/** Every saved login, without its password. */
export const browserLogins = () =>
  call<BrowserLogin[]>('browser_logins', z.array(s.browserLoginSchema))
/** A saved login's password, for the user to see or copy. */
export const browserLoginPassword = (id: string) =>
  call<string>('browser_login_password', z.string(), { id })
/** Saves a login the user typed, or changes one; returns its id. */
export const browserLoginSave = (login: BrowserLoginInput) =>
  call<string>('browser_login_save', z.string(), { login })
/** Deletes saved logins. */
export const browserLoginsRemove = (ids: string[]) =>
  call<void>('browser_logins_remove', none, { ids })
/** Fills a login the user picked into a browser tab's page; says how much of it went in. */
export const browserLoginFill = (tab: string, id: string) =>
  call<Filled>('browser_login_fill', s.filledSchema, { tab, id })
/** The password a tab's offer to save is about, for the user to see. */
export const browserLoginOffered = (tab: string) =>
  call<string>('browser_login_offered', z.string(), { tab })
/** Answers a tab's offer to save a login. */
export const browserLoginAnswer = (tab: string, answer: LoginAnswer) =>
  call<void>('browser_login_answer', none, { tab, answer })
/** Lets the user pick a CSV file of logins for `profile`; null: they cancelled. */
export const browserLoginsImport = (profile: string) =>
  call<LoginsImported | null>('browser_logins_import', s.loginsImportedSchema.nullable(), {
    profile
  })
/** Writes every login to a file the user picks, readable by anyone who opens it; false: they cancelled. */
export const browserLoginsExport = () => call<boolean>('browser_logins_export', z.boolean())
/** The settings of saved logins. */
export const browserLoginSettings = () =>
  call<LoginSettings>('browser_login_settings', s.loginSettingsSchema)
/** Offers to save logins of `site` (null: of any site), or no more. */
export const browserLoginsOffer = (site: string | null, on: boolean) =>
  call<void>('browser_logins_offer', none, { site, on })
/** Turns syncing logins to the user's other devices on or off. */
export const browserLoginsSync = (on: boolean) => call<void>('browser_logins_sync', none, { on })
/** Closes a browser tab's page. */
export const browserClose = (tab: string) => call<void>('browser_close', none, { tab })
/** Frees a page out of view: the address to load again, or null when it must stay (typed text, sound). */
export const browserSleep = (tab: string) =>
  call<string | null>('browser_sleep', z.string().nullable(), { tab })

/** Lines containing `query` in the project's files (any case unless `how` says); null if not a repository. */
export const searchProject = (target: GitTarget, query: string, how?: Partial<SearchHow>) =>
  call<SearchMatch[] | null>('search_project', z.array(s.searchMatchSchema).nullable(), {
    ...target,
    query,
    how: how ?? null
  })

/** Opens a file of the target's folder (`path` relative to it) in the default app. */
export const openProjectFile = (
  target: { sessionId: string } | { projectId: string },
  path: string
) => call<void>('open_project_file', none, { ...target, path })
/** Puts back the files a reply changed (its diffs in order); refuses with `undo.changed` if one changed since. */
export const chatUndo = (sessionId: string, diffs: { path: string; unified: string }[]) =>
  call<void>('chat_undo', none, { sessionId, diffs })
/** A Claude chat's ponytail band, or null when ponytail is not running in it. */
export const ponytailBand = (sessionId: string) =>
  call<PonytailBand | null>('ponytail_band', s.ponytailBandSchema.nullable(), { sessionId })
/** Opens ponytail's board of every task in the default app. */
export const ponytailBoard = () => call<void>('ponytail_board', none)
/** A commit message for the session's changes, from a one-shot CLI run. */
export const gitWriteMessage = (sessionId: string, repo?: string) =>
  call<string>('git_write_message', z.string(), { sessionId, repo })
export const gitInit = (projectId: string) => call<void>('git_init', none, { projectId })
export const ptyWrite = (id: string, data: string) => call<void>('pty_write', none, { id, data })
export const ptyResize = (id: string, cols: number, rows: number) =>
  call<void>('pty_resize', none, { id, cols, rows })
/**
 * Sets whether terminals go on while the app is closed, and returns those that did; null while
 * the background program is slow to start: worth asking again. With `host`, those on that SSH host;
 * null when it is not connected.
 */
export const terminalsKept = (on: boolean, host: string | null = null) =>
  call<KeptTerminal[] | null>('terminals_kept', z.array(s.keptTerminalSchema).nullable(), {
    on,
    host
  })
/** Sets whether agents and terminals go on while the app is closed. */
export const backgroundSet = (on: boolean) => call<void>('background_set', none, { on })
/** What runs now, and what of it goes on when the app quits. */
export const backgroundWork = () => call<Work>('background_work', s.workSchema)
/** Ends the agents and terminals that would go on while the app is closed. */
export const backgroundStop = () => call<void>('background_stop', none)
/** Quits, and ends every agent and terminal. */
export const quitCompletely = () => call<void>('quit_completely', none)
export const ptyKill = (id: string) => call<void>('pty_kill', none, { id })
/** Lets go of a terminal that moves to another window; the last message here is `moved`. */
export const ptyHold = (id: string) => call<void>('pty_hold', none, { id })
/** Shows here a terminal another window let go of. */
export const ptyAttach = (id: string, onOutput: Channel<PtyMessage>) =>
  call<void>('pty_attach', none, { id, onOutput })

/** Opens a window that starts with `start` (`features/windows/moves.ts`); returns its label. */
export const windowOpen = (title: string, start: string) =>
  call<string>('window_open', z.string(), { title, start })
/** What this window starts with; null for the main one. */
export const windowStart = () => call<string | null>('window_start', z.string().nullable())
/** Brings one of Nexum's windows to the front. */
export const windowShow = (label: string) => call<void>('window_show', none, { label })

export const marketItems = (
  accountId: string,
  view: View,
  section: Section,
  search: string,
  refresh: boolean
) =>
  call<ItemsPage>('market_items', s.itemsPageSchema, { accountId, view, section, search, refresh })
export const marketDetails = (accountId: string, id: string) =>
  call<MarketDetails>('market_details', s.marketDetailsSchema, { accountId, id })
export const marketMarketplaces = (accountId: string) =>
  call<Marketplace[]>('market_marketplaces', z.array(s.marketplaceSchema), { accountId })
/** Whether plugin sync is on. */
export const marketSyncGet = () => call<boolean>('market_sync_get', z.boolean())
/** Turns plugin sync on or off. */
export const marketSyncSet = (on: boolean) => call<void>('market_sync_set', none, { on })
/** Plugins recorded for `client` on any of the user's computers. */
export const marketSynced = (client: ClientKind) =>
  call<SyncedPlugin[]>('market_synced', z.array(s.syncedPluginSchema), { client })
/** Runs `action` once per account, one after another; one result each. */
export const marketRun = (accountIds: string[], action: MarketAction) =>
  call<RunResult[]>('market_run', z.array(s.runResultSchema), { accountIds, action })
/** Starts a marketplace terminal run; returns the PTY id. */
export const marketTerminal = (
  accountId: string,
  action: TerminalAction,
  cols: number,
  rows: number,
  onOutput: Channel<PtyMessage>
) => call<string>('market_terminal', z.string(), { accountId, action, cols, rows, onOutput })
/** The MCP servers of Settings, and where each is on. */
export const mcpServersList = () =>
  call<SharedServer[]>('mcp_servers_list', z.array(s.sharedServerSchema))
/** Well-known MCP servers: name and address. */
export const mcpServersKnown = () =>
  call<[string, string][]>('mcp_servers_known', z.array(z.tuple([z.string(), z.string()])))
/** Turns a server on in `places` and off elsewhere; one result for each change. `had`: accounts whose CLI has it. */
export const mcpServersSave = (setup: McpSetup, places: McpPlace[], had: string[] = []) =>
  call<RunResult[]>('mcp_servers_save', z.array(s.runResultSchema), { setup, places, had })
/** Turns a server off everywhere and forgets it. */
export const mcpServersRemove = (name: string) =>
  call<RunResult[]>('mcp_servers_remove', z.array(s.runResultSchema), { name })
/** Whether the user's own terminals have the `nexum` command. */
export const cliStatus = () => call<CommandStatus>('cli_status', s.commandStatusSchema)
/** Puts the `nexum` command in the user's own terminals, or takes it away. */
export const cliSet = (on: boolean) => call<CommandStatus>('cli_set', s.commandStatusSchema, { on })
export const marketOpenFolder = (accountId: string, id: string) =>
  call<void>('market_open_folder', none, { accountId, id })
export const marketOpenOpencodeConfig = (accountId: string) =>
  call<void>('market_open_opencode_config', none, { accountId })
export const marketForget = (accountId: string, packageName: string) =>
  call<void>('market_forget', none, { accountId, package: packageName })

// ------------------------------------------------------------------ sync

export const syncStatus = () => call<SyncStatus>('sync_status', s.syncStatusSchema)
/** Syncs without waiting for the next change; the `synced` event tells when it is done. */
export const syncNow = () => call<void>('sync_now', none)
/** Signs in in the browser; `provider` goes straight to GitHub or Google. */
export const syncSignIn = (args: {
  provider?: 'github' | 'google'
  approvedText: string
  closeText: string
  refusedText: string
  retryText: string
}) => call<SyncStatus>('sync_sign_in', s.syncStatusSchema, args)
/** Emails a 6-digit sign-in code to `email`, written in `lang`. */
export const syncEmailSend = (email: string, lang: string) =>
  call<void>('sync_email_send', none, { email, lang })
/** Signs in with the emailed code, without a browser. */
export const syncEmailSignIn = (email: string, code: string) =>
  call<SyncStatus>('sync_email_sign_in', s.syncStatusSchema, { email, code })
/** Aborts the sign-in waiting for the browser; it then fails with `sync.cancelled`. */
export const syncSignInCancel = () => call<void>('sync_sign_in_cancel', none)
/** Deletes the Nexum account on the server, then forgets it here. */
export const syncDeleteAccount = () => call<void>('sync_delete_account', none)
export const syncSignOut = () => call<void>('sync_sign_out', none)
export const syncSetup = () => call<string>('sync_setup', z.string())
export const syncSetupConfirm = (lastGroup: string) =>
  call<void>('sync_setup_confirm', none, { lastGroup })
export const syncJoinRequest = () => call<void>('sync_join_request', none)
export const syncJoinPoll = () => call<JoinState>('sync_join_poll', s.joinStateSchema)
export const syncJoinFinish = () => call<void>('sync_join_finish', none)
export const syncPending = () =>
  call<PendingDevice[]>('sync_pending', z.array(s.pendingDeviceSchema))
export const syncApprove = (id: string) => call<void>('sync_approve', none, { id })
export const syncReject = (id: string) => call<void>('sync_reject', none, { id })
export const syncRecover = (text: string) => call<void>('sync_recover', none, { text })
export const syncDevices = () => call<DeviceInfo[]>('sync_devices', z.array(s.deviceInfoSchema))
export const syncRemoveDevice = (id: string) => call<void>('sync_remove_device', none, { id })
/** Names a device (empty clears it); the name syncs, sealed, to every computer. */
export const syncRenameDevice = (id: string, name: string) =>
  call<void>('sync_rename_device', none, { id, name })
export const syncWipe = () => call<void>('sync_wipe', none)
export const syncStartAgain = () => call<string>('sync_start_again', z.string())
export const syncMergeCandidates = () =>
  call<MergePair[]>('sync_merge_candidates', z.array(s.mergePairSchema))
export const syncMerge = (picks: MergePair[]) => call<void>('sync_merge', none, { picks })

/** What New team submits for a coordinator. */
export type NewCoordinator = {
  projectId: string
  accountId: string
  name: string
  goal: string
  permissionMode: string | null
}

/** What New team submits. */
export type NewTeam = {
  projectId: string
  name: string
  agents: {
    role: TeamRole
    accountId: string
    client: ClientKind
    permissionMode: string | null
  }[]
  auto: boolean
  maxRounds: number
  /** A CLI effort value for all three agents, or null for the CLI's default. */
  effort?: string | null
  /** A chat whose conversation briefs the Planner. */
  briefFrom?: string | null
}

/** Every automation, with its newest run. */
export const automationsList = () =>
  call<Automation[]>('automations_list', z.array(s.automationSchema))
/** An automation's runs, newest first. */
export const automationsRuns = (id: string) =>
  call<AutomationRun[]>('automations_runs', z.array(s.automationRunSchema), { id })
/** When a schedule runs next; null when it can't be read or never runs. */
export const automationsNext = (schedule: string) =>
  call<number | null>('automations_next', z.number().nullable(), { schedule })
/** Adds an automation, or changes `id`. */
export const automationsSave = (id: string | null, setup: AutomationSetup) =>
  call<Automation>('automations_save', s.automationSchema, { id, setup })
/** Turns an automation on or off. */
export const automationsSetEnabled = (id: string, on: boolean) =>
  call<void>('automations_set_enabled', none, { id, on })
/** Forgets an automation and its runs; the chats they made stay. */
export const automationsRemove = (id: string) => call<void>('automations_remove', none, { id })
/** Starts an automation now. */
export const automationsRun = (id: string) => call<void>('automations_run', none, { id })

/** The window is up: starts the Telegram bots, which say `texts` from now on. */
export const botsStart = (texts: BotTexts) => call<void>('bots_start', none, { texts })
/** Every Telegram bot, and how its line stands. */
export const botsList = () => call<BotRow[]>('bots_list', z.array(s.botRowSchema))
/** Adds the bot `token` belongs to; `takeOver` takes it from the server that uses it now. */
export const botsAdd = (setup: BotSetup, token: string, takeOver: boolean) =>
  call<string>('bots_add', z.string(), { setup, token, takeOver })
/** Changes a bot; its token and owner stay. */
export const botsSave = (id: string, setup: BotSetup) =>
  call<void>('bots_save', none, { id, setup })
/** Stops a bot and forgets it and its token; its chats stay. */
export const botsRemove = (id: string) => call<void>('bots_remove', none, { id })
/** Switches a bot off, or on again. */
export const botsPause = (id: string, paused: boolean) =>
  call<void>('bots_pause', none, { id, paused })
/** What makes its sender the bot's owner; null once it has one. */
export const botsCode = (id: string) =>
  call<BotCode | null>('bots_code', s.botCodeSchema.nullable(), { id })

/** Every SSH host the user added, and how its link stands. */
export const sshHosts = () => call<HostRow[]>('ssh_hosts', z.array(s.hostRowSchema))
/** The hosts the user's SSH config names. */
export const sshConfigHosts = () => call<string[]>('ssh_config_hosts', z.array(z.string()))
/** The Linux distributions of this computer (WSL). */
export const sshWsl = () => call<WslDistro[]>('ssh_wsl', z.array(s.wslDistroSchema))
/** Adds a host: a name from the config, or an address as typed. Returns its id. */
export const sshAdd = (host: string, name: string) =>
  call<string>('ssh_add', z.string(), { host, name })
/** Gives a host another name. */
export const sshRename = (id: string, name: string) => call<void>('ssh_rename', none, { id, name })
/** Disconnects a host and takes it out of the list. */
export const sshRemove = (id: string) => call<void>('ssh_remove', none, { id })
/**
 * Connects to a host. A host that is new here gives back its fingerprint instead: with the
 * user's yes, that comes back as `trust`.
 */
export const sshConnect = (id: string, useSystem: boolean, trust: string | null) =>
  call<string | null>('ssh_connect', z.string().nullable(), { id, useSystem, trust })
/** Connects the hosts that were in use, now or when they can be reached. */
export const sshReconnect = (useSystem: boolean) => call<void>('ssh_reconnect', none, { useSystem })
/** The ports of a connected host, and where each is open on this computer. */
export const sshPorts = (id: string) =>
  call<HostPort[]>('ssh_ports', z.array(s.hostPortSchema), { id })
/** Opens a port of a host on this computer, as `here` or a free number; says which. */
export const sshForward = (id: string, there: number, here: number | null) =>
  call<number>('ssh_forward', z.number(), { id, there, here })
/** Closes a port of a host on this computer. */
export const sshUnforward = (id: string, there: number) =>
  call<void>('ssh_unforward', none, { id, there })
/** The cloud machines a project's repo file can make. */
export const machinesList = (projectId: string) =>
  call<MachinePlan[]>('machines_list', z.array(s.machinePlanSchema), { projectId })
/** Makes one and adds it as a host; null when it was stopped. */
export const machineCreate = (projectId: string, name: string, approvedOnce: string | null) =>
  call<string | null>('machine_create', z.string().nullable(), { projectId, name, approvedOnce })
/** Stops making one; what was made is taken away. */
export const machineStop = (projectId: string, name: string) =>
  call<void>('machine_stop', none, { projectId, name })
/** Ends a host's machine with the script it was made with, and removes the host. */
export const machineDestroy = (id: string) => call<void>('machine_destroy', none, { id })
/** Ends the link to a host. */
export const sshDisconnect = (id: string) => call<void>('ssh_disconnect', none, { id })
/** Puts the helper on a connected host; an older one ends with all it runs. */
export const sshInstall = (id: string) => call<void>('ssh_install', none, { id })
/** Ends the helper on a connected host and all it runs, and deletes it there. */
export const sshUninstall = (id: string) => call<void>('ssh_uninstall', none, { id })
/** The agents installed on a connected host, and whether each is signed in there. */
export const sshAccounts = (id: string) =>
  call<HostAccount[]>('ssh_accounts', z.array(s.hostAccountSchema), { id })
/** The sign-ins on hosts that chats were started with. */
export const sshKnownAccounts = () =>
  call<Account[]>('ssh_known_accounts', z.array(s.accountSchema))
/** The folder of a project on a host; null until the user said it. */
export const sshFolder = (id: string, projectId: string) =>
  call<string | null>('ssh_folder', z.string().nullable(), { id, projectId })
/** Remembers the folder of a project on a connected host; gives back its full path. */
export const sshSetFolder = (id: string, projectId: string, folder: string) =>
  call<string>('ssh_set_folder', z.string(), { id, projectId, folder })

/** What to list of a service. */
export type IssueFilter = { pulls: boolean; query: string; mine: boolean; limit: number }
/** A change to an issue; an assignee of null is nobody. */
export type IssueEdit =
  | { type: 'state' | 'priority'; id: string }
  | { type: 'assignee'; id: string | null }
  | { type: 'comment'; body: string }
/** The open issues or pull requests of a service; GitHub's and GitLab's are the project's. */
export const issuesList = (source: IssueSource, project: string, filter: IssueFilter) =>
  call<Issue[]>('issues_list', z.array(s.issueSchema), { source, project, filter })
/** One issue with its text, comments and what it can become. */
export const issuesPage = (source: IssueSource, project: string, id: string) =>
  call<IssuePage>('issues_page', s.issuePageSchema, { source, project, id })
/** Changes an issue, or comments on it. */
export const issuesEdit = (source: IssueSource, project: string, id: string, edit: IssueEdit) =>
  call<void>('issues_edit', none, { source, project, id, edit })
/** Where a new issue can go: Linear's teams or Jira's projects; empty for the others. */
export const issuesSpaces = (source: IssueSource) =>
  call<IssueChoice[]>('issues_spaces', z.array(s.issueChoiceSchema), { source })
/** Opens a new issue in the project's repository, or in `space`. */
export const issuesCreate = (
  source: IssueSource,
  project: string,
  space: string,
  title: string,
  body: string
) => call<Issue>('issues_create', s.issueSchema, { source, project, space, title, body })
/** The GitHub Projects of the repository's owner. */
export const issuesBoards = (project: string) =>
  call<IssueChoice[]>('issues_boards', z.array(s.issueChoiceSchema), { project })
/** One GitHub Project as a board. */
export const issuesBoard = (project: string, number: number) =>
  call<Board>('issues_board', s.boardSchema, { project, number })
/** Moves a card of a GitHub Project to another column. */
export const issuesBoardMove = (
  project: string,
  board: string,
  field: string,
  card: string,
  column: string
) => call<void>('issues_board_move', none, { project, board, field, card, column })
/** How the services behind the Tasks page stand. */
export const integrationsStatus = () =>
  call<Integration[]>('integrations_status', z.array(s.integrationSchema))
/** What connects Linear or Jira; Jira's `user` is empty for a token that stands alone. */
export type IntegrationLogin =
  | { source: 'linear'; secret: string }
  | { source: 'jira'; site: string; user: string; secret: string }
/** Checks a key with its service and keeps it in the system's secret store; whose it is. */
export const integrationConnect = (login: IntegrationLogin) =>
  call<string>('integration_connect', z.string(), { login })
/** Forgets a service's key. */
export const integrationDisconnect = (source: IssueSource) =>
  call<void>('integration_disconnect', none, { source })

/** A project's active teams. */
export const teamsList = (projectId: string) =>
  call<Team[]>('teams_list', z.array(s.teamSchema), { projectId })
/** Creates a team: its worktree and three sessions. */
export const teamCreate = (newTeam: NewTeam) =>
  call<Team>('team_create', s.teamSchema, { new: newTeam })
/** Makes a coordinator in its own worktree and sends it the goal. */
export const coordinatorCreate = (coordinator: NewCoordinator) =>
  call<Session>('coordinator_create', s.sessionSchema, { new: coordinator })
/** The workers of a chat, and what each is doing. */
export const crewWorkers = (id: string) =>
  call<Worker[]>('crew_workers', z.array(s.workerSchema), { id })
/** Sends a pending hand-over, optionally to another agent or with edited text. */
export const teamSendHandover = (id: string, to: TeamRole | null, text: string | null) =>
  call<void>('team_send_handover', none, { id, to, text })
/** Drops a pending hand-over. */
export const teamDismissHandover = (id: string) => call<void>('team_dismiss_handover', none, { id })

// ---------------------------------------------------------------- profile

export const profileGet = () => call<Profile>('profile_get', s.profileSchema)
/** Saves the user's own picture (a PNG, at most 1 MiB); sent as the raw body. */
export const profileSetPhoto = (bytes: Uint8Array) => call<void>('profile_set_photo', none, bytes)
/** Saves the user's own full name and alias; a blank one is cleared. */
export const profileSetNames = (fullName: string, alias: string) =>
  call<void>('profile_set_names', none, { names: { fullName, alias } })
/** Removes the user's own picture. */
export const profileClearPhoto = () => call<void>('profile_clear_photo', none)
