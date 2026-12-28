/**
 * The message box: Enter sends, Shift+Enter adds a line. Its footer, as Orca's: attach (+), the
 * permission pill, then Nexum's account and worktree pills (new sessions only) and the clock
 * (send later, when a limit resets) left; the model button (model, effort, switching account),
 * the context ring and a round Send (or Stop while a reply is running) right. Under the box sit
 * the folder (a click copies its path) and the branch. While the agent works, Enter queues the
 * message and ⌘Enter sends it into the running turn (Settings → Chat swaps them). `@` picks a project file, `#`
 * a chat or pull request and `/` a command; picking only inserts text.
 */
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { useTranslation } from 'react-i18next'
import { clientAccent } from '../../components/ClientBadge'
import { BranchIcon, StopIcon } from '../../components/icons'
import {
  ArrowUp,
  ChevronDown,
  ClipboardList,
  FilePenLine,
  Folder,
  GitBranch,
  Hammer,
  Hand,
  Pencil,
  Plus,
  Reply,
  X,
  type LucideIcon
} from 'lucide-react'
import { pressed, useKeyText } from '../../lib/keyboard/shortcuts'
import { copyText } from '../../lib/toast'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Checkbox } from '../../components/ui/checkbox'
import { Tip } from '../../components/ui/tooltip'
import { LinkChip } from '../links/LinkMark'
import type { DraftLink } from '../../stores/app'
import type { KeptDraft } from '../../lib/api'
import { useKeptDrafts } from '../../stores/keptDrafts'
import { loadModels, modelsOf, useModelNames, useModels, useStars } from '../../stores/models'
import { KeptDrafts } from './KeptDrafts'
import { useSetup } from '../../stores/setup'
import { cn } from '../../lib/cn'
import { hostOf } from '../../lib/place'
import type { Account, AttachmentSource, ClientKind, FollowUp, QueueWindow } from '../../lib/api'
import {
  fromFile,
  freePreviews,
  fromPath,
  MAX_ATTACHMENTS,
  PASTED,
  PendingChips,
  type Pending
} from './Attachments'
import { intoComposer } from './addToChat'
import { AnnotateDialog } from './AnnotateDialog'
import { DictationButton, DictationChip } from './dictation/DictationButton'
import { insertSpoken } from './dictation/speech'
import { useDictation } from './dictation/useDictation'
import { ContextRing } from './ContextRing'
import { effortStops, levelFromStored } from './effort'
import { sendTime } from './format'
import {
  MENTION_EVENT,
  activeToken,
  insertPick,
  mentionValue,
  rank,
  withChats,
  type HashRow,
  type MentionDetail,
  type Token,
  without
} from './mentions'
import { ModelMenu } from './ModelMenu'
import { defaultModel, displayModel } from './modelName'
import { OptionPill, type Choice } from './OptionPill'
import { limitMode, modeAllowed, usePolicy, usePolicyText } from '../../lib/policy'
import { planModeOf, takeCommand, type OwnCommand } from './ownCommands'
import { excerptOf, withQuote, type ReplyTarget } from './reply'
import type { SwitchTarget } from './switchTargets'
import type { ContextUse } from './transcript'
import { AccountListBox } from '../accounts/AccountListBox'
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover'

/** The CLI start-up options the model menu and pills edit. */
export type Options = {
  model: string | null
  effort: string | null
  permissionMode: string | null
}

/** Props for the composer. */
export type ComposerProps = {
  account: Account | undefined
  accounts: Account[]
  isDraft: boolean
  running: boolean
  options: Options
  /** The context in use, or null when unknown. */
  context: ContextUse | null
  /** What the box starts with ("Continue here" puts its summary there). */
  initialText?: string
  /** Files it starts with, attached. */
  initialFiles?: string[]
  /** Told what the box holds as it changes (a chat being created keeps it). */
  onTyped?: (text: string, attachments: AttachmentSource[]) => void
  /** Told what is unsent as it changes: not a waiting message being edited. */
  onUnsent?: (text: string, attachments: AttachmentSource[]) => void
  /** Gets the unsent text and files when the composer goes away (another tab is shown). */
  onLeave?: (text: string, attachments: AttachmentSource[]) => void
  /** The box's hint, instead of the usual one. */
  placeholder?: string
  /** Nothing can be sent now (the hint says why); typing still works. */
  blocked?: boolean
  /** The session id (or a draft's project id) the Files tab's `@` targets. */
  id?: string
  /** Sends the text and attachments; resolves false when it failed (both come back to the box). */
  onSend: (text: string, attachments: AttachmentSource[]) => Promise<boolean>
  /** Saves pasted or dropped bytes for sending; returns their path. */
  stageFile?: (name: string, bytes: Uint8Array) => Promise<string>
  /** Opens the file picker for attachments; absent = no paperclip. */
  pickFiles?: () => Promise<string[]>
  onStop: () => void
  onOptions: (p: Partial<Options>) => void
  onAccount: (id: string) => void
  /** New sessions in a git repository: whether to work in a new worktree. */
  worktree?: {
    on: boolean
    disabled: boolean
    onToggle: () => void
    /** The "from main" button beside it, given what is typed. */
    from: (message: string) => ReactNode
  }
  /** Shown above the text: what a draft belongs to. */
  above?: ReactNode
  /** Shown under the text: the repositories a draft's chat works in. */
  below?: ReactNode
  /** Drafts: the linked issue or pull request. */
  link?: {
    current: DraftLink | null
    /** Offers pasted text; true = it was an address and became the link. */
    onPaste: (text: string) => boolean
    onRemove: () => void
  }
  /** A new worktree in a project with a setup script: whether to run it (Phase 4 §6.1.1). */
  setup?: { on: boolean; onToggle: () => void }
  /** Lists the project's files for `@` (null: not a git repository). */
  files?: () => Promise<string[] | null>
  /** What `#` offers. */
  hash?: HashRow[]
  /** `#` was typed: what it offers may have to be read. */
  onHash?: () => void
  /** Models and modes the account's CLI offers (OpenCode); undefined = Claude's own lists. */
  cliOptions?: { models: string[]; modes: string[] }
  /** The account's `/` commands, as its CLI last reported them; null before it has run. */
  commands?: { names: string[]; skills: string[] } | null
  /** Existing sessions: the limit windows to queue for (`resetsAt` null = no reading). */
  queue?: {
    windows: { window: QueueWindow; resetsAt: number | null }[]
    /** Queues the text; resolves false when it failed (the text is kept). */
    onQueue: (text: string, window: QueueWindow, runAfter: number) => Promise<boolean>
  }
  /** Existing sessions: what Enter does while the agent works (Phase 4 §6.2.2). */
  followUps?: {
    /** Enter queues and ⌘Enter sends into the turn; off, the other way round. */
    queues: boolean
    /** The CLI takes a message into a running turn; the others are stopped first. */
    steers: boolean
    /** Its host is not connected: messages wait until it is. */
    away?: boolean
    /** The waiting message being edited here, if any. */
    editing: FollowUp | null
    onQueue: (text: string, attachments: AttachmentSource[]) => Promise<boolean>
    onSave: (id: string, text: string, attachments: AttachmentSource[]) => Promise<boolean>
    onCancelEdit: () => void
    /** Sends the first waiting message now. */
    onSteerFirst: () => void
  }
  /** `/fork`; absent = there is nothing to fork yet. */
  onFork?: () => void
  /** `/mcp`: shows the chat's MCP servers. */
  onMcp?: () => void
  /** `/clear`: the agent forgets the chat; absent = not now (it works). */
  onClear?: () => void
  /** `/goal`: the agent can work by itself until a goal is reached. */
  goals?: boolean
  /** `/btw` and `/side`: asks in a side chat; resolves false when it failed (the text is kept). */
  onSide?: (text: string, attachments: AttachmentSource[]) => Promise<boolean>
  /** The message being answered: its quote goes before the text (Phase 4 §6.2.7). */
  reply?: ReplyTarget | null
  /** The reply was sent or given up. */
  onReplyDone?: () => void
  /** What the user sent here, oldest first, for Up and Down in an empty box. */
  sent?: string[]
  /** The model id the CLI last reported, if any ("claude-opus-5-5"). */
  reportedModel?: string | null
  /** The project whose saved drafts ⌘S adds to; without it the box has none. */
  draftsFor?: string
  /** The accounts "More models" offers. */
  targets?: SwitchTarget[]
  /** Hands to one of `targets`, with a model if picked; absent = none can be picked now. */
  onSwitch?: (accountId: string, model?: string | null) => void
  /** This chat is being handed off: the model button says so. */
  handingOff?: boolean
  /** Where the chat works: its folder (worktree or project) and branch, shown under the box. */
  place?: { path: string; branch: string | null }
}

/** Each permission mode's icon in the pill (null = the CLI's default, ask before edits). */
const MODE_ICONS: Record<string, LucideIcon> = {
  ask: Hand,
  acceptEdits: FilePenLine,
  plan: ClipboardList,
  build: Hammer
}

/** Permission modes offered; the modes that skip prompts are left out on purpose. */
const MODES = [null, 'acceptEdits', 'plan'] as const

/** The modes a CLI is known to offer, until it has reported its own. */
const KNOWN_MODES: Partial<Record<ClientKind, string[]>> = {
  open_code: ['build', 'plan'],
  codex: ['read-only', 'auto']
}

/** CLI modes that skip every question, left out as Claude's is. */
const SKIPS = /yolo|bypass|full.?access|autopilot|dont.?ask|danger/i

/** From this many bytes on, pasted text becomes a file. */
const LONG_PASTE = 32 * 1024

/** The composer. */
export function Composer(p: ComposerProps) {
  const { t } = useTranslation()
  const otherKeys = useKeyText('sendOther')
  const [text, setText] = useState(p.initialText ?? '')
  const [draftsOpen, setDraftsOpen] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  // One state for both, so a refusal decided while adding can't be lost.
  const [{ pending, attachError }, setAttached] = useState<{
    pending: Pending[]
    attachError: string | null
  }>(() => ({
    pending: (p.initialFiles ?? []).map(fromPath),
    attachError: null
  }))
  const canSend =
    !p.blocked &&
    (text.trim() !== '' || pending.length > 0 || !!p.link?.current) &&
    !(p.isDraft && !p.account)
  // Editing a waiting message: it takes the box, and what was typed comes back afterwards.
  const editing = p.followUps?.editing ?? null
  const [edited, setEdited] = useState<{ id: string; text: string; pending: Pending[] } | null>(
    null
  )
  if (editing && editing.id !== edited?.id) {
    setEdited({ id: editing.id, text: edited?.text ?? text, pending: edited?.pending ?? pending })
    setText(editing.text)
    setAttached({
      pending: editing.attachments.flatMap((a) =>
        a.path ? [{ name: a.name, mime: a.mime, source: { path: a.path } }] : []
      ),
      attachError: null
    })
  } else if (!editing && edited) {
    setEdited(null)
    setText(edited.text)
    setAttached({ pending: edited.pending, attachError: null })
  }
  /** Puts what the box holds aside; false when it couldn't be saved, and the box keeps it. */
  async function putAside(): Promise<boolean> {
    if (text.trim() === '' && pending.length === 0) {
      return true
    }
    const files = pending.flatMap((a) => ('path' in a.source ? [a.source.path] : []))
    if (!(await useKeptDrafts.getState().keep(p.draftsFor!, text, files))) {
      return false
    }
    // What was typed or attached while it was saved stays.
    setText((now) => (now === text ? '' : now))
    setAttached((now) => ({ ...now, pending: now.pending.filter((a) => !pending.includes(a)) }))
    freePreviews(pending)
    return true
  }
  const editingId = editing?.id
  useEffect(() => {
    if (editingId) {
      box.current?.focus()
    }
  }, [editingId])
  const { onTyped } = p
  useEffect(() => {
    onTyped?.(
      text,
      pending.map((a) => a.source)
    )
  }, [onTyped, text, pending])
  const { onUnsent } = p
  const unsent = edited?.text ?? text
  const unsentFiles = edited?.pending ?? pending
  useEffect(() => {
    onUnsent?.(
      unsent,
      unsentFiles.map((a) => a.source)
    )
  }, [onUnsent, unsent, unsentFiles])
  // Read at unmount: what was being typed, not the waiting message being edited.
  const leave = useRef(() => {})
  leave.current = () => {
    p.onLeave?.(
      edited?.text ?? text,
      (edited?.pending ?? pending).map((a) => a.source)
    )
    freePreviews([...pending, ...(edited?.pending ?? [])])
  }
  const onScreen = useRef(false)
  useEffect(() => {
    onScreen.current = true
    return () => {
      onScreen.current = false
      leave.current()
    }
  }, [])
  /** Puts a message that couldn't be sent before what was typed since. */
  const putFirst = useRef((_text: string, _files: Pending[]) => {})
  putFirst.current = (back, files) => {
    const before = (now: string) => [back, now].filter((x) => x.trim()).join('\n\n')
    if (edited) {
      // The box holds a waiting message now: it goes with the text set aside for it.
      setEdited({
        ...edited,
        text: before(edited.text),
        pending: [...files, ...edited.pending]
      })
      return
    }
    setText(before)
    setAttached((now) => ({ ...now, pending: [...files, ...now.pending] }))
  }
  /** What couldn't be sent goes back to its chat's box, on screen or not. */
  function giveBack(back: string, files: Pending[]) {
    if (onScreen.current) {
      return putFirst.current(back, files)
    }
    freePreviews(files)
    if (p.id) {
      const paths = files.flatMap((a) => ('path' in a.source ? [a.source.path] : []))
      intoComposer(p.id, back, paths, true)
    }
  }
  const listId = useId()
  const [caret, setCaret] = useState(text.length)
  // The menu only shows while the box has focus.
  const [focused, setFocused] = useState(false)
  // Esc hides the menu until the text changes.
  const [dismissed, setDismissed] = useState(false)
  // undefined: not read yet; read when the caret reaches an `@` word, dropped when it leaves.
  const [fileList, setFileList] = useState<string[] | null | 'loading' | undefined>(undefined)
  // onChange and onSelect both fire for one keystroke: this keeps it to one read.
  const reading = useRef(false)
  const [selected, setSelected] = useState(0)
  // The effort stop under the pointer while dragging; null shows the stored one.
  const [liveEffort, setLiveEffort] = useState<string | null>(null)
  // A file picked in the Files tab for this composer goes at the end of the text;
  // text from elsewhere (a side chat) goes on its own paragraph.
  useEffect(() => {
    if (!p.id) {
      return
    }
    const onMention = (e: Event) => {
      const detail = (e as CustomEvent<MentionDetail>).detail
      if (detail.id !== p.id) {
        return
      }
      detail.received = true
      const { path, text: added, attach: paths = [] } = detail
      if (detail.drop) {
        setText((t) => without(t, added ?? ''))
        const gone = (a: Pending) => 'path' in a.source && paths.includes(a.source.path)
        setAttached((now) => ({ ...now, pending: now.pending.filter((a) => !gone(a)) }))
        return
      }
      const files = paths.map(fromPath)
      if (detail.first) {
        return putFirst.current(added ?? '', files)
      }
      if (files.length > 0) {
        setAttached((now) => ({ ...now, pending: [...now.pending, ...files] }))
      }
      if (path !== undefined) {
        setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${mentionValue(path)} `)
      } else if (added) {
        setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${added}` : added))
      }
      box.current?.focus()
    }
    window.addEventListener(MENTION_EVENT, onMention)
    return () => window.removeEventListener(MENTION_EVENT, onMention)
  }, [p.id])
  // Where the caret goes after a pick, applied once the new text is on screen.
  const pendingCaret = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (pendingCaret.current === null) {
      return
    }
    box.current?.setSelectionRange(pendingCaret.current, pendingCaret.current)
    pendingCaret.current = null
  }, [text])

  const client = p.account?.client ?? 'claude'
  const known = useModels((s) => s[p.account?.id ?? ''])
  const stars = useStars()
  // The button shows a new name at once.
  useModelNames()
  // Back on the default, what the CLI reported last is still the model picked before.
  const [outdated, setOutdated] = useState<string | null>(null)
  // Claude's options are known here; every other CLI reports its own.
  const fromCli = client !== 'claude'
  const cliModes = (p.cliOptions?.modes ?? KNOWN_MODES[client] ?? []).filter(
    (m) => !SKIPS.test(m) && modeAllowed(client, m)
  )
  const planMode = fromCli ? planModeOf(cliModes) : 'plan'
  // What the chat really gets where a policy decides.
  const permissionMode = limitMode(client, p.options.permissionMode)
  const setBy = usePolicyText()
  const modeNote = usePolicy((s) => s.modes.length > 0) ? setBy : undefined
  const planOn = !!planMode && permissionMode === planMode
  // The mode plan mode was turned on from, which its chip goes back to.
  const [beforePlan, setBeforePlan] = useState<string | null>(null)
  /** Changes the permission mode, noting what plan mode replaces. */
  function setMode(next: string | null) {
    if (next === planMode && !planOn) {
      setBeforePlan(permissionMode)
    }
    p.onOptions({ permissionMode: next })
  }
  // The next message goes to a side chat (`/btw`).
  const [aside, setAside] = useState(false)
  const reply = editing ? null : p.reply
  useEffect(() => {
    if (reply) {
      box.current?.focus()
    }
  }, [reply])
  // The earlier message Up brought back; editing it ends the walk.
  const [recalled, setRecalled] = useState<{ index: number; text: string } | null>(null)
  /** Brings back the message before or after the one shown; false leaves the key to the caret. */
  function recall(by: 1 | -1, at: number): boolean {
    const here = recalled && recalled.text === text ? recalled.index : null
    const past = by < 0 ? !text.slice(0, at).includes('\n') : !text.slice(at).includes('\n')
    if (editing || !p.sent || !past || (here === null && (text !== '' || by > 0))) {
      return false
    }
    let index = (here ?? p.sent.length) + by
    // Files sent without words leave nothing to bring back, and a repeat is one stop.
    while (p.sent[index] !== undefined && (!p.sent[index].trim() || p.sent[index] === text)) {
      index += by
    }
    if (index < 0) {
      return here !== null
    }
    const back = p.sent[index] ?? ''
    setRecalled(back ? { index, text: back } : null)
    pendingCaret.current = back.length
    setText(back)
    setCaret(back.length)
    // A brought-back `/command` opens no menu, which would take the arrows.
    setDismissed(true)
    return true
  }
  const own: OwnCommand[] = editing
    ? []
    : [
        ...(planMode ? (['plan'] as const) : []),
        ...(p.onFork ? (['fork'] as const) : []),
        ...(p.onSide ? (['btw', 'side'] as const) : []),
        ...(p.onMcp ? (['mcp'] as const) : []),
        ...(p.onClear ? (['clear'] as const) : []),
        ...(p.goals ? (['goal'] as const) : [])
      ]
  const ownKey = own.join()

  const token = focused && !dismissed ? activeToken(text, caret) : null
  // `@` needs a file source; `/` a CLI that reports commands (undefined = it doesn't).
  const opens = {
    '@': !!p.files,
    '#': !!p.hash,
    '/': own.length > 0 || p.commands !== undefined
  }
  const menu = token && opens[token.kind] ? token : null
  const names = p.commands?.names
  // Nexum's own commands come first, instead of the CLI's of the same name.
  const commands = useMemo(
    () => [...new Set([...ownKey.split(',').filter(Boolean), ...(names ?? [])])],
    [ownKey, names]
  )
  const list = menu?.kind === '@' ? fileList : menu?.kind === '/' ? commands : undefined
  const query = menu?.query
  // Ranking 20 000 paths is too slow to redo on every arrow press.
  const { hash } = p
  const hashed = menu?.kind === '#'
  const rows = useMemo(() => {
    if (query === undefined) {
      return []
    }
    if (hashed) {
      const of = (chats: boolean) =>
        (hash ?? []).filter((r) => !!r.chat === chats).map((r) => r.label)
      return [...rank(of(true), query), ...rank(of(false), query)]
    }
    return Array.isArray(list) ? rank(list, query) : []
  }, [list, query, hashed, hash])
  const loading = menu?.kind === '@' && fileList === 'loading'
  const empty = !menu
    ? null
    : loading
      ? t('chat.mention.loading')
      : menu.kind === '/' && !p.commands
        ? t('chat.mention.noCommands')
        : menu.kind === '@' && fileList === null
          ? t('chat.mention.notRepo')
          : null
  const current = Math.min(selected, rows.length - 1)

  /** Tracks the caret; reads the files when it reaches an `@` word, forgets them when it leaves. */
  function follow(next: string, at: number) {
    setCaret(at)
    const kind = activeToken(next, at)?.kind
    if (kind === '#') {
      p.onHash?.()
    }
    if (kind !== '@') {
      if (!reading.current) {
        setFileList(undefined)
      }
    } else if (fileList === undefined && p.files && !reading.current) {
      reading.current = true
      setFileList('loading')
      p.files()
        .then(setFileList, () => setFileList(null))
        .finally(() => (reading.current = false))
    }
  }

  /** Runs the command of ours `next` starts with, and returns the text and caret without it. */
  function command(next: string, at: number): { text: string; caret: number } {
    const took = takeCommand(next, own)
    if (!took) {
      return { text: next, caret: at }
    }
    if (took.command !== 'plan') {
      setAside(true)
    } else if (!planOn && planMode) {
      setMode(planMode)
    }
    const caret = Math.max(0, at - (next.length - took.rest.length))
    pendingCaret.current = caret
    return { text: took.rest, caret }
  }

  /** Takes in typed text: a fresh menu (Esc undone, first row chosen). */
  function edit(typed: string, end: number) {
    const { text: next, caret: at } = command(typed, end)
    setText(next)
    setDismissed(false)
    setSelected(0)
    follow(next, at)
  }

  /** Inserts the picked row in place of the token. */
  function pick(t: Token, value: string) {
    const row = t.kind === '#' ? hash?.find((r) => r.label === value) : undefined
    const picked = insertPick(text, caret, t, row?.insert ?? value)
    const r = command(picked.text, picked.caret)
    pendingCaret.current = r.caret
    setText(r.text)
    setCaret(r.caret)
    setFileList(undefined)
  }

  const dictation = useDictation(p.id, (spoken) => {
    // Where the caret is now, or in place of what is selected.
    const { selectionStart = text.length, selectionEnd = text.length } = box.current ?? {}
    setText((now) => {
      const r = insertSpoken(now, selectionStart, selectionEnd, spoken)
      pendingCaret.current = r.caret
      return r.text
    })
  })
  // Sending while dictating waits for the last words, then sends what the box holds by then.
  const [sendNext, setSendNext] = useState<{ other: boolean } | null>(null)
  const sendNow = useRef(send)
  sendNow.current = send
  useEffect(() => {
    if (sendNext && dictation.state === 'idle') {
      setSendNext(null)
      void sendNow.current(sendNext.other)
    }
  }, [sendNext, dictation.state])

  /** Adds checked attachments; the last refusal (if any) is shown under the chips. */
  async function attach(
    found: Promise<Pending | { error: string; values?: Record<string, string> }>[]
  ) {
    const results = await Promise.all(found)
    let error: string | null = null
    const ok: Pending[] = []
    for (const r of results) {
      if ('error' in r) {
        error = t(r.error, r.values ?? {})
      } else {
        ok.push(r)
      }
    }
    setAttached(({ pending: now }) => {
      const room = Math.max(0, MAX_ATTACHMENTS - now.length)
      return {
        pending: [...now, ...ok.slice(0, room)],
        attachError: ok.length > room ? t('chat.attach.tooMany') : error
      }
    })
  }

  /** A pasted or dropped file, staged in the backend. */
  const stagedFrom = (file: File) =>
    fromFile(file, p.stageFile ?? (() => Promise.reject(new Error('no staging'))))

  // The picture or video open for notes; `index`: the attachment the marked picture replaces.
  const [annotating, setAnnotating] = useState<{
    source: { name: string; url: string; video: boolean }
    index?: number
  } | null>(null)
  /** Attaches files; a video can't be sent, so one opens for its frames to be annotated. */
  function take(files: FileList) {
    const all = Array.from(files)
    const video = all.find((f) => f.type.startsWith('video/'))
    if (video) {
      setAnnotating({ source: { name: video.name, url: URL.createObjectURL(video), video: true } })
    }
    void attach(all.filter((f) => !f.type.startsWith('video/')).map(stagedFrom))
  }
  // ⇧ held with V: that paste stays text.
  const asText = useRef(false)
  /** Turns a long pasted text into a file; false leaves the paste to the box. */
  function takeText(said: string, at: { selectionStart: number; selectionEnd: number }): boolean {
    const file = new File([said], PASTED, { type: 'text/markdown' })
    const fits = file.size >= LONG_PASTE && file.size <= 1024 * 1024
    if (asText.current || !fits || pending.length >= MAX_ATTACHMENTS) {
      return false
    }
    const { selectionStart: from, selectionEnd: to } = at
    void stagedFrom(file).then((made) =>
      'error' in made
        ? setText((now) => now.slice(0, from) + said + now.slice(to))
        : attach([Promise.resolve(made)])
    )
    return true
  }
  /** Closes the notes; a video's URL was made for them. */
  function closeNotes() {
    if (annotating?.source.video) {
      URL.revokeObjectURL(annotating.source.url)
    }
    setAnnotating(null)
  }
  /** Puts the marked picture in the message (in place of the plain one) and its notes in the text. */
  async function addNotes(picture: File, notes: string) {
    const marked = await stagedFrom(picture)
    if ('error' in marked) {
      throw new Error(marked.error)
    }
    const index = annotating?.index
    if (index === undefined) {
      await attach([Promise.resolve(marked)])
    } else {
      setAttached(({ pending: now }) => ({
        pending: now.map((a, i) => (i === index ? marked : a)),
        attachError: null
      }))
    }
    setText((now) => (now.trim() ? `${now.trimEnd()}\n\n${notes}\n` : `${notes}\n`))
  }

  /** Removes one pending attachment. */
  function unattach(index: number) {
    freePreviews(pending.slice(index, index + 1))
    setAttached({ pending: pending.filter((_, i) => i !== index), attachError: null })
  }

  // While the agent works, Enter queues or sends into the turn; ⌘Enter does the other.
  const away = !aside && !!p.followUps?.away
  const working = (p.running || away) && !aside ? p.followUps : undefined
  const queues = away || !!working?.queues
  // A new chat's message is on its way: another would make a second chat.
  const making = useRef(false)
  if (!p.isDraft) {
    making.current = false
  }
  /** Queues, saves or sends, and clears the box; what fails comes back. `other`: ⌘Enter. */
  async function send(other = false) {
    if (dictation.state !== 'idle') {
      if (await dictation.finish()) {
        setSendNext({ other })
      }
      return
    }
    if (p.isDraft && making.current) {
      return
    }
    if (!canSend) {
      if (other && text === '' && working && !away && !editing) {
        working.onSteerFirst()
      }
      return
    }
    if (own.includes('fork') && text.trim() === '/fork') {
      setText('')
      p.onFork?.()
      return
    }
    if (own.includes('mcp') && text.trim() === '/mcp') {
      setText('')
      p.onMcp?.()
      return
    }
    if (own.includes('clear') && text.trim() === '/clear') {
      setText('')
      p.onClear?.()
      return
    }
    if (own.includes('goal') && text.trim() === '/goal') {
      return
    }
    const files = pending.map((a) => a.source)
    if (editing) {
      await p.followUps?.onSave(editing.id, withChats(text, hash ?? []), files)
      return
    }
    const go =
      aside && p.onSide
        ? p.onSide
        : working && (away || queues !== other)
          ? working.onQueue
          : p.onSend
    // A CLI command only works as the first word, so it goes without the quote.
    const isCommand = [...(names ?? []), ...own].some(
      (n) => text === `/${n}` || text.startsWith(`/${n} `)
    )
    const message = isCommand ? text : withQuote(withChats(text, hash ?? []), reply)
    // Emptied now: a start can take half a minute, and what is typed meanwhile is the next message.
    setText('')
    setAttached({ pending: [], attachError: null })
    // A box that closes at once is never drawn empty: it must not leave the sent text behind.
    leave.current = () => p.onLeave?.('', [])
    setAside(false)
    if (reply) {
      p.onReplyDone?.()
    }
    let sent = false
    making.current = p.isDraft
    try {
      sent = await go(message, files)
    } finally {
      making.current = false
      if (sent) {
        freePreviews(pending)
      } else {
        giveBack(message, pending)
        if (aside) {
          setAside(true)
        }
      }
    }
  }

  const dictating = dictation.state !== 'idle' && !p.blocked
  const placeholder =
    p.placeholder ??
    t(
      aside
        ? 'chat.own.sidePlaceholder'
        : away
          ? 'ssh.away.placeholder'
          : queues
            ? 'followUps.placeholder'
            : 'chat.placeholder'
    )
  /** What ⌘Enter does now. */
  const hint = !working?.queues ? 'hintQueue' : working.steers ? 'hintSteer' : 'hintInterrupt'
  const modeLabel = (m: string | null) => t(`chat.options.${m ?? 'ask'}`)
  // OpenCode starts in `build`; the others start as their own settings say.
  const cliDefault = client === 'open_code' ? 'build' : 'defaultModel'
  const cliModeLabel = (m: string | null) =>
    // Some name a mode by a URL ending in `#name`.
    t(`chat.options.${m ?? cliDefault}`, { defaultValue: m?.slice(m.lastIndexOf('#') + 1) })
  // While planning, the pill shows the mode that comes back; the chip beside it says Plan.
  const planChip = planOn && modeAllowed(client, beforePlan)
  const mode = planChip ? beforePlan : permissionMode
  /** The permission pill's face: the mode's icon, its name and a chevron. */
  const pillLabel = (mode: string | null, label: string) => {
    const Icon = MODE_ICONS[mode ?? (client === 'open_code' ? 'build' : 'ask')] ?? Hand
    return (
      <>
        <Icon aria-hidden className="size-3.5" />
        {label}
        <ChevronDown aria-hidden className="size-3" />
      </>
    )
  }
  // A value the CLI doesn't offer (kept from another account) isn't sent, so show the default.
  const offered = (v: string | null, list: string[] | undefined) =>
    // Before the CLI has reported its list, trust the stored value.
    list === undefined || (v !== null && list.includes(v)) ? v : null
  /** Menu choices from a list of values. */
  const choices = <V extends string | null>(
    values: readonly V[],
    label: (v: V) => string
  ): Choice<V>[] =>
    values.map((value) => ({
      value,
      label: label(value),
      // An agent's own modes have no sentence of ours.
      about: t(`chat.options.about.${client}.${value ?? 'own'}`, { defaultValue: '' })
    }))
  const model = fromCli ? offered(p.options.model, p.cliOptions?.models) : p.options.model
  const reported = model === null && p.reportedModel === outdated ? null : p.reportedModel
  const stops = effortStops(client)
  // Its CLI's own list; before that was asked, what this chat's CLI named, else the built-in one.
  const named = fromCli ? p.cliOptions?.models : undefined
  const modelList = modelsOf(client, known ?? (named && { main: named, more: [] }), stars)
  const savedLevel = stops ? levelFromStored(stops, p.options.effort) : ''
  // The pill follows the drag; the slider gets only the saved level, or it would see the
  // dragged level as already committed and never report the release.
  const level = liveEffort ?? savedLevel

  return (
    <div
      // Same 760px column as the transcript; 18px side margins on narrow panes.
      className="relative mx-auto mb-3.5 w-[calc(100%-36px)] max-w-(--chat-content-max-width)"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) {
          return
        }
        // Files are attachments here, not a pane being moved.
        e.preventDefault()
        e.stopPropagation()
        take(e.dataTransfer.files)
      }}
    >
      {/* A `#` that matches nothing is just text: a color, say. */}
      {menu && !(hashed && rows.length === 0) && (
        <MentionMenu
          kind={menu.kind}
          rows={rows}
          hash={hash ?? []}
          skills={p.commands?.skills ?? []}
          own={menu.kind === '/' ? own : []}
          selected={current}
          empty={empty}
          id={listId}
          onPick={(v) => pick(menu, v)}
        />
      )}
      <div
        data-composer-box
        className="@container rounded-[14px] border border-input bg-background-secondary px-3 pt-2.5 pb-1.5 shadow-sm"
      >
        {p.above}
        {editing && (
          <div className="flex items-center gap-2 pb-1 text-[13px] text-muted-foreground">
            <Pencil aria-hidden className="size-3" />
            {t('followUps.editing')}
            <button
              type="button"
              onClick={p.followUps?.onCancelEdit}
              className="ml-auto h-6 rounded px-1.5 hover:bg-default hover:text-foreground"
            >
              {t('queue.cancel')}
            </button>
          </div>
        )}
        {reply && (
          <div className="mb-1 flex items-center gap-2 text-[13px] text-muted-foreground">
            <Reply aria-hidden className="size-3.5 flex-none" />
            <span className="min-w-0 flex-1 truncate">{excerptOf(reply.text)}</span>
            <button
              type="button"
              aria-label={t('chat.reply.cancel')}
              onClick={p.onReplyDone}
              className="grid size-6 flex-none place-items-center rounded hover:bg-default hover:text-foreground"
            >
              <X aria-hidden className="size-3" />
            </button>
          </div>
        )}
        {p.link?.current && <LinkChip link={p.link.current} onRemove={p.link.onRemove} />}
        <PendingChips
          items={pending}
          onRemove={unattach}
          onText={(index, said) => {
            unattach(index)
            setText((now) => [now.trimEnd(), said].filter(Boolean).join('\n\n'))
            box.current?.focus()
          }}
          onAnnotate={(index, url) =>
            setAnnotating({ source: { name: pending[index].name, url, video: false }, index })
          }
        />
        {annotating && (
          <AnnotateDialog source={annotating.source} onAdd={addNotes} onClose={closeNotes} />
        )}
        {attachError && <p className="pb-1.5 text-[13px] text-red">{attachError}</p>}
        <textarea
          ref={box}
          // Lets the chat's approval shortcuts tell the composer from other text fields.
          data-composer=""
          data-part
          onPaste={(e) => {
            const files = e.clipboardData?.files
            if (!files || files.length === 0) {
              const said = e.clipboardData?.getData('text/plain') ?? ''
              if (p.link?.onPaste(said) || takeText(said, e.currentTarget)) {
                e.preventDefault()
              }
              return
            }
            e.preventDefault()
            take(files)
          }}
          value={text}
          rows={Math.max(2, Math.min(8, text.split('\n').length))}
          aria-controls={menu ? listId : undefined}
          aria-activedescendant={menu && rows.length > 0 ? `${listId}-${current}` : undefined}
          onChange={(e) => edit(e.target.value, e.target.selectionStart)}
          onSelect={(e) => follow(e.currentTarget.value, e.currentTarget.selectionStart)}
          onFocus={(e) => {
            setFocused(true)
            follow(e.currentTarget.value, e.currentTarget.selectionStart)
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            asText.current = e.shiftKey && e.key.toLowerCase() === 'v'
            // Keys inside an IME composition belong to the IME (picking a candidate).
            if (e.nativeEvent.isComposing) {
              return
            }
            if (p.draftsFor && !editing && pressed('saveDraft', e.nativeEvent)) {
              e.preventDefault()
              if (canSend) {
                void putAside()
              } else {
                setDraftsOpen(true)
              }
              return
            }
            if (menu && e.key === 'Escape') {
              e.preventDefault()
              setDismissed(true)
              return
            }
            if (editing && e.key === 'Escape') {
              e.preventDefault()
              p.followUps?.onCancelEdit()
              return
            }
            if (reply && !aside && e.key === 'Escape') {
              e.preventDefault()
              p.onReplyDone?.()
              return
            }
            if (aside && (e.key === 'Escape' || (e.key === 'Backspace' && text === ''))) {
              e.preventDefault()
              setAside(false)
              return
            }
            if (menu && rows.length > 0) {
              const move = { ArrowDown: 1, ArrowUp: -1 }[e.key]
              if (move) {
                e.preventDefault()
                setSelected((current + move + rows.length) % rows.length)
                return
              }
              if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
                e.preventDefault()
                pick(menu, rows[current])
                return
              }
            }
            if (
              (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
              !(e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) &&
              recall(e.key === 'ArrowUp' ? -1 : 1, e.currentTarget.selectionStart)
            ) {
              e.preventDefault()
              return
            }
            // A half-typed `@path` must not be sent while the list is still coming.
            if (loading && (e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
              e.preventDefault()
              return
            }
            const other = pressed('sendOther', e.nativeEvent)
            if (other || (e.key === 'Enter' && !e.shiftKey)) {
              e.preventDefault()
              void send(other)
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className="min-h-[3.25rem] w-full resize-none overflow-x-hidden bg-transparent px-0.5 py-1 font-(family-name:--chat-font-family) text-(length:--chat-font-size) leading-(--chat-line-height) outline-none placeholder:text-faint"
        />
        {p.below}
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <span className="flex min-w-0 flex-wrap items-center gap-0.5">
            {p.pickFiles && (
              <Tip label={t('chat.attach.button')}>
                <button
                  type="button"
                  aria-label={t('chat.attach.button')}
                  onClick={() =>
                    void p
                      .pickFiles?.()
                      .then((paths) => attach(paths.map((path) => Promise.resolve(fromPath(path)))))
                  }
                  className="grid size-8 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground"
                >
                  <Plus className="size-4" />
                </button>
              </Tip>
            )}
            {(p.isDraft || p.account) && (
              <AccountPill
                account={p.account}
                targets={p.targets ?? []}
                accounts={p.accounts}
                onPick={p.isDraft ? p.onAccount : p.onSwitch}
              />
            )}
            {fromCli ? (
              // An agent without modes has no pill.
              cliModes.length > 0 && (
                <OptionPill
                  label={pillLabel(offered(mode, cliModes), cliModeLabel(offered(mode, cliModes)))}
                  heading={t('chat.options.opencodeMode')}
                  // OpenCode's default is one of its modes; the others can go back to their own.
                  choices={choices(
                    client === 'open_code' || !modeAllowed(client, null)
                      ? cliModes
                      : [null, ...cliModes],
                    cliModeLabel
                  )}
                  value={offered(mode, cliModes) ?? (client === 'open_code' ? 'build' : null)}
                  onPick={setMode}
                  note={modeNote}
                />
              )
            ) : (
              <OptionPill
                label={pillLabel(mode, modeLabel(mode))}
                heading={t('chat.options.mode')}
                choices={choices(
                  MODES.filter((m) => modeAllowed(client, m)),
                  modeLabel
                )}
                value={permissionMode as (typeof MODES)[number]}
                onPick={setMode}
                note={modeNote}
              />
            )}
            {planChip && (
              <FooterChip
                label={t('chat.own.planChip')}
                icon={<ClipboardList aria-hidden className="size-3" />}
                off={t('chat.own.planOff')}
                onOff={() => setMode(beforePlan)}
              />
            )}
            {p.draftsFor && !editing && (
              <KeptDrafts
                open={draftsOpen}
                onOpenChange={setDraftsOpen}
                onUse={async (d: KeptDraft) => {
                  setDraftsOpen(false)
                  if (await putAside()) {
                    setText(d.text)
                    setAttached({
                      pending: d.files.map(fromPath),
                      attachError: null
                    })
                    void useKeptDrafts.getState().forget(d.id)
                    box.current?.focus()
                  }
                }}
              />
            )}
            <DictationChip d={dictation} />
            {aside && (
              <FooterChip
                label={t('chat.own.sideChip')}
                off={t('chat.own.sideOff')}
                onOff={() => {
                  setAside(false)
                  box.current?.focus()
                }}
              />
            )}
            {p.worktree && <WorktreePill {...p.worktree} />}
            {p.worktree?.on && p.worktree.from(text)}
            {p.setup && (
              <label className="flex items-center gap-1.5 text-[13px] whitespace-nowrap text-muted-foreground">
                <Checkbox size="sm" checked={p.setup.on} onCheckedChange={p.setup.onToggle} />
                {t('hooks.runSetup')}
              </label>
            )}
            {p.queue && text.trim() !== '' && (
              <SendLater
                {...p.queue}
                account={p.account?.name ?? ''}
                onPick={async (w, at) => {
                  setText('')
                  if (!(await p.queue?.onQueue(text, w, at))) {
                    giveBack(text, [])
                  }
                }}
              />
            )}
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <ModelMenu
              // The last known lists show at once; what the CLIs answer replaces them.
              onOpen={() => p.accounts.forEach((a) => void loadModels(a))}
              accent={clientAccent(client)}
              label={
                p.handingOff ? (
                  t('chat.handOff.working')
                ) : (
                  <>
                    {model === null ? defaultModel(reported) : displayModel(model, reported)}
                    {stops && (
                      <span className="text-muted-foreground">{t(`effort.levels.${level}`)}</span>
                    )}
                  </>
                )
              }
              disabled={p.handingOff}
              client={client}
              models={[null, ...modelList.main]}
              more={modelList.more}
              model={model}
              reported={model === null ? reported : null}
              onModel={(m) => {
                if (model !== null) {
                  setOutdated(p.reportedModel ?? null)
                }
                p.onOptions({ model: m })
              }}
              stops={stops}
              effort={savedLevel}
              onEffortInput={setLiveEffort}
              onEffortCommit={(id) => {
                setLiveEffort(null)
                p.onOptions({ effort: id })
              }}
              targets={p.targets ?? []}
              onSwitch={p.onSwitch}
            />
            {p.context !== null && <ContextRing use={p.context} />}
            {working && !away && !editing && otherKeys && (
              <span className="hidden text-2xs text-faint @md:inline">
                {t(`followUps.${hint}`, { key: otherKeys })}
              </span>
            )}
            <span className="flex items-center gap-1.5 pl-1.5">
              <DictationButton d={dictation} />
              {p.running && !editing && (
                <button
                  type="button"
                  onClick={p.onStop}
                  aria-label={t('chat.stop')}
                  className="grid size-8 flex-none place-items-center rounded-full bg-default text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <StopIcon />
                </button>
              )}
              {(!p.running || editing || ((working || aside) && (canSend || dictating))) && (
                <button
                  type="button"
                  onClick={() => void send()}
                  disabled={!canSend && !dictating}
                  aria-label={t(
                    editing ? 'followUps.save' : queues ? 'followUps.queueButton' : 'chat.send'
                  )}
                  className="grid size-8 flex-none place-items-center rounded-full bg-theme-accent-fill text-theme-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:bg-foreground/12 disabled:text-muted-foreground"
                >
                  <ArrowUp className="size-4" />
                </button>
              )}
            </span>
          </span>
        </div>
      </div>
      {p.place && <Place {...p.place} />}
    </div>
  )
}

/** A chip in the footer for something the next message is sent with, and the × that takes it off. */
function FooterChip(p: { label: string; icon?: ReactNode; off: string; onOff: () => void }) {
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-md bg-primary-soft pr-0.5 pl-2 text-xs whitespace-nowrap text-primary">
      {p.icon}
      {p.label}
      <Tip label={p.off}>
        <button
          type="button"
          aria-label={p.off}
          onClick={p.onOff}
          className="grid size-6 place-items-center rounded hover:bg-primary/15"
        >
          <X aria-hidden className="size-3" />
        </button>
      </Tip>
    </span>
  )
}

/** Send later and its "Send when <account>'s limit resets" menu. */
function SendLater(
  p: NonNullable<ComposerProps['queue']> & {
    account: string
    onPick: (window: QueueWindow, at: number) => void
  }
) {
  const { t, i18n } = useTranslation()
  // Read when the menu opens: a reset already past would send at once.
  const [now, setNow] = useState(() => Date.now())
  return (
    <DropdownMenu onOpenChange={(open) => open && setNow(Date.now())}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="h-7 rounded-md px-2 text-[13px] whitespace-nowrap text-muted-foreground hover:bg-default hover:text-foreground"
        >
          {t('queue.sendLater')}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end">
        <DropdownMenuLabel>{t('queue.menuTitle', { account: p.account })}</DropdownMenuLabel>
        {p.windows.map(({ window, resetsAt: at }) => {
          const resetsAt = at !== null && at > now ? at : null
          return (
            <DropdownMenuItem
              key={window}
              disabled={resetsAt === null}
              onSelect={() => resetsAt !== null && p.onPick(window, resetsAt)}
              className="flex justify-between gap-6"
            >
              {t(window === 'five_hour' ? 'queue.fiveHour' : 'queue.sevenDay')}
              <span className="text-[13px] text-faint">
                {resetsAt === null ? t('queue.noReading') : sendTime(resetsAt, i18n.language)}
              </span>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** `⑂ New worktree` (amber) or `⑂ Same folder`; a click toggles it. */
function WorktreePill({ on, disabled, onToggle }: NonNullable<ComposerProps['worktree']>) {
  const { t } = useTranslation()
  const pill = (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'flex items-center gap-1 rounded-md px-2 py-0.5 text-[13px] whitespace-nowrap disabled:opacity-50',
        on
          ? 'bg-primary-soft text-primary'
          : 'bg-default text-muted-foreground hover:text-foreground'
      )}
    >
      <BranchIcon width={12} height={12} />
      {t(on ? 'chat.worktreeOn' : 'chat.worktreeOff')}
    </button>
  )
  if (!disabled) {
    return pill
  }
  return (
    <Tip label={t('chat.worktreeNeedsCommit')}>
      {/* A disabled button gets no hover events, so the tip sits on a wrapper. */}
      <span className="inline-flex">{pill}</span>
    </Tip>
  )
}

/** The popover above the composer listing files (`@`), chats and pull requests (`#`) or commands (`/`). */
function MentionMenu(p: {
  kind: Token['kind']
  rows: string[]
  /** What the rows of `#` are, by label. */
  hash: readonly HashRow[]
  skills: string[]
  /** Nexum's own commands among the rows, shown with what they do. */
  own: readonly string[]
  selected: number
  /** Shown under the rows, if any (loading, no repository, no command list yet). */
  empty: string | null
  /** The listbox id; row `i` is `${id}-${i}` (the textarea points at it). */
  id: string
  onPick: (value: string) => void
}) {
  const { t } = useTranslation()
  // Arrows can move the choice past the visible rows: keep it in view.
  useEffect(() => {
    document.getElementById(`${p.id}-${p.selected}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [p.id, p.selected])
  const refs = p.kind === '#' ? p.rows.map((v) => p.hash.find((r) => r.label === v)) : []
  // Where the pull requests start, under a heading of their own.
  const firstPr = refs.findIndex((r) => r && !r.chat)
  const title = { '@': 'files', '#': firstPr === 0 ? 'prs' : 'chats', '/': 'commands' }[p.kind]
  // The dimmed part: a file's folder, or a command's plugin.
  const split = (v: string) => {
    const at = { '@': v.lastIndexOf('/') + 1, '#': 0, '/': v.indexOf(':') + 1 }[p.kind]
    return [v.slice(0, at), v.slice(at)]
  }
  return (
    <div className="absolute bottom-full left-0 mb-1.5 w-[420px] max-w-full overflow-hidden rounded-[10px] border border-input bg-surface shadow-[0_10px_30px_#0008]">
      <div className="px-3 pt-2 pb-1 text-[12px] text-faint">{t(`chat.mention.${title}`)}</div>
      {p.rows.length === 0 ? (
        !p.empty && (
          <p className="px-3 py-2.5 text-[13px] text-faint">{t('chat.mention.noMatch')}</p>
        )
      ) : (
        <ul id={p.id} role="listbox" className="max-h-[240px] overflow-y-auto">
          {p.rows.map((v, i) => {
            const [dim, main] = split(v)
            return (
              <Fragment key={v}>
                {i === firstPr && i > 0 && (
                  <li role="presentation" className="px-3 pt-2 pb-1 text-[12px] text-faint">
                    {t('chat.mention.prs')}
                  </li>
                )}
                <li
                  id={`${p.id}-${i}`}
                  role="option"
                  aria-selected={i === p.selected}
                  // mousedown, not click: the textarea keeps its focus and caret.
                  onMouseDown={(e) => {
                    e.preventDefault()
                    p.onPick(v)
                  }}
                  className={cn(
                    'flex cursor-pointer items-baseline gap-2 px-3 py-[5px] text-[13px]',
                    p.kind !== '#' && 'font-mono',
                    i === p.selected && 'bg-default shadow-[inset_2px_0_var(--color-primary)]'
                  )}
                >
                  <span className="truncate">
                    {p.kind === '/' && '/'}
                    <span className="text-faint">{dim}</span>
                    {main}
                  </span>
                  {refs[i] && (
                    <span className="ml-auto flex-none text-[12px] text-faint">
                      {refs[i].detail}
                    </span>
                  )}
                  {p.own.includes(v) && (
                    <span className="ml-auto truncate font-sans text-[12px] text-faint">
                      {t(`chat.own.${v}`)}
                    </span>
                  )}
                  {!p.own.includes(v) && p.skills.includes(v) && (
                    <span className="ml-auto rounded border border-input px-1.5 font-sans text-[11px] text-muted-foreground">
                      {t('chat.mention.skill')}
                    </span>
                  )}
                </li>
              </Fragment>
            )
          })}
        </ul>
      )}
      {p.empty && <p className="px-3 py-2.5 text-[13px] text-faint">{p.empty}</p>}
      <div className="border-t border-border px-3 py-1.5 text-[12px] text-faint">
        {t('chat.mention.help')}
      </div>
    </div>
  )
}

/** The account that answers: a pill that opens the accounts list, grouped by provider. */
function AccountPill(p: {
  account?: Account
  targets: SwitchTarget[]
  accounts: Account[]
  /** Absent while the chat can't change accounts (mid-reply). */
  onPick?: (id: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const host = hostOf(p.account?.configDir)
  // Only the accounts whose agent is installed here (until that is known, all); a host says its own.
  const agents = useSetup((s) => s.agents)
  const ids = new Set(
    p.accounts
      .filter((a) => hostOf(a.configDir) || agents[a.client]?.installed !== false)
      .map((a) => a.id)
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={!p.onPick}
          className={cn(
            'h-6 max-w-[14rem] truncate rounded-md bg-default px-2 text-[13px] whitespace-nowrap text-muted-foreground hover:text-foreground',
            !p.account && 'bg-warn-bg text-warn-text'
          )}
        >
          {p.account
            ? t(host ? 'ssh.accountOn' : 'chat.accountPill', {
                client: t(`clients.${p.account.client}`),
                name: p.account.name
              })
            : t('chat.pickAccount')}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="p-1">
        <AccountListBox
          targets={p.targets.filter((x) => ids.has(x.account.id))}
          onSelect={(id) => {
            p.onPick?.(id)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The row under the box: the folder the chat works in (a click copies its path) and its branch. */
function Place({ path, branch }: { path: string; branch: string | null }) {
  const name = path.split(/[\\/]/).findLast(Boolean) ?? path
  return (
    <div className="mt-1 flex h-6 min-w-0 items-center gap-3 px-3 text-2xs text-faint">
      <Tip label={path}>
        <button
          type="button"
          onClick={() => void copyText(path)}
          className="flex h-6 min-w-0 items-center gap-1.5 hover:text-foreground"
        >
          <Folder aria-hidden className="size-3 flex-none" />
          <span className="truncate">{name}</span>
        </button>
      </Tip>
      {branch && (
        <span className="flex min-w-0 items-center gap-1.5">
          <GitBranch aria-hidden className="size-3 flex-none" />
          <span className="truncate font-mono">{branch}</span>
        </span>
      )}
    </div>
  )
}
