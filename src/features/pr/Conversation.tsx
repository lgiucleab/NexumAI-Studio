/** What people said on a pull request, in order: comments, reviews and threads on its lines. */
import { CheckIcon, SmilePlusIcon, SparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Button } from '../../components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Textarea } from '../../components/ui/textarea'
import { DiffView } from '../../components/diff'
import type {
  GitTarget,
  PrAction,
  PrComment,
  PrPage,
  PrThread,
  PrVerdict,
  Reaction
} from '../../lib/api'
import { cn } from '../../lib/cn'
import { timeAgo } from '../../lib/format'
import { Markdown } from '../chat/Markdown'
import { askToSend, fence } from '../send/send'
import { tail } from './hunk'
import type { PartProps } from './MergeBar'

/** How many lines of its code a thread shows. */
const LINES = 4

/** GitHub's reactions, in its order. */
const EMOJI: Record<Reaction, string> = {
  THUMBS_UP: '👍',
  THUMBS_DOWN: '👎',
  LAUGH: '😄',
  HOORAY: '🎉',
  CONFUSED: '😕',
  HEART: '❤️',
  ROCKET: '🚀',
  EYES: '👀'
}

/** A reaction's name, for screen readers. */
function reactionText(t: TFunction, reaction: Reaction): string {
  return {
    THUMBS_UP: t('pr.reaction.thumbsUp'),
    THUMBS_DOWN: t('pr.reaction.thumbsDown'),
    LAUGH: t('pr.reaction.laugh'),
    HOORAY: t('pr.reaction.hooray'),
    CONFUSED: t('pr.reaction.confused'),
    HEART: t('pr.reaction.heart'),
    ROCKET: t('pr.reaction.rocket'),
    EYES: t('pr.reaction.eyes')
  }[reaction]
}

/** What a review decided, in words. */
function verdictText(t: TFunction, verdict: PrVerdict): string {
  return {
    approved: t('pr.verdict.approved'),
    changesRequested: t('pr.verdict.changesRequested'),
    commented: t('pr.verdict.commented')
  }[verdict]
}

/** The message about comments, which other people wrote. */
function prompt(
  t: TFunction,
  target: GitTarget,
  page: PrPage,
  said: PrComment[],
  thread?: PrThread
) {
  const { number, title } = page.pr
  return [
    t('pr.prompt', { n: number, title }),
    ...(target.repo ? [t('ci.inRepo', { repo: target.repo })] : []),
    ...(thread ? [place(thread), fence('code', thread.hunk)] : []),
    ...said.map((c) => `${c.author}:\n${fence('comment', c.body)}`)
  ].join('\n\n')
}

/** Where a thread is: "src/a.ts:27". */
const place = (t: PrThread) => (t.line ? `${t.path}:${t.line}` : t.path)

/** The conversation. */
export function Conversation({ target, page, busy, act }: PartProps) {
  const { t } = useTranslation()
  const send = (said: PrComment[], thread?: PrThread) =>
    askToSend({
      title: t('pr.sendTitle'),
      hint: t('pr.sendHint'),
      text: prompt(t, target, page, said, thread),
      target
    })
  const items = [
    ...page.comments.map((comment) => ({ at: comment.at, id: comment.id, comment })),
    ...page.threads.map((thread) => ({ at: thread.comments[0]?.at ?? '', id: thread.id, thread }))
  ].sort((a, b) => a.at.localeCompare(b.at))
  return (
    <div className="mx-auto flex max-w-[860px] flex-col gap-2.5 p-3.5">
      <Card>
        <Said comment={page.description} busy={busy} act={act} empty={t('pr.noDescription')} />
      </Card>
      {items.map((item) =>
        'thread' in item ? (
          <Thread key={item.id} thread={item.thread} busy={busy} act={act} send={send} />
        ) : (
          <Card key={item.id}>
            <Said comment={item.comment} busy={busy} act={act}>
              {item.comment.body.trim() && <ToAgent onClick={() => send([item.comment])} />}
            </Said>
          </Card>
        )
      )}
      <Write
        label={t('pr.leaveComment')}
        button={t('pr.comment')}
        busy={busy}
        onSend={(text) => act({ kind: 'comment', id: page.id, text })}
      />
    </div>
  )
}

/** A bordered box. */
function Card({ children }: { children: React.ReactNode }) {
  return <article className="rounded-lg border border-border">{children}</article>
}

/** "Send to agent". */
function ToAgent({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button type="button" variant="outline" size="xs" onClick={onClick}>
      <SparklesIcon aria-hidden />
      {t('pr.toAgent')}
    </Button>
  )
}

/** A conversation on a line; a resolved one is folded. */
function Thread(p: {
  thread: PrThread
  busy: boolean
  act: (action: PrAction) => Promise<boolean>
  send: (said: PrComment[], thread: PrThread) => void
}) {
  const { t } = useTranslation()
  const { thread, busy, act } = p
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? !thread.resolved
  const state = thread.resolved ? t('pr.resolved') : thread.outdated ? t('pr.outdated') : null
  return (
    <Card>
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-[13px]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setChosen(!open)}
          className="mr-auto min-w-0 truncate text-left font-mono hover:underline"
        >
          {place(thread)}
        </button>
        {state && <span className="text-faint">{state}</span>}
        <ToAgent onClick={() => p.send(thread.comments, thread)} />
        {thread.canResolve && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() =>
              void act({ kind: 'resolve', thread: thread.id, resolved: !thread.resolved })
            }
          >
            {!thread.resolved && <CheckIcon aria-hidden />}
            {t(thread.resolved ? 'pr.reopen' : 'pr.resolve')}
          </Button>
        )}
      </header>
      {open && (
        <>
          <div className="border-b border-border">
            <DiffView path={thread.path} patch={tail(thread.hunk, LINES)} />
          </div>
          {thread.comments.map((c) => (
            <Said key={c.id} comment={c} busy={busy} act={act} />
          ))}
          {thread.canReply && (
            <div className="px-3 pb-2.5">
              <Write
                label={t('pr.reply')}
                button={t('pr.replyButton')}
                busy={busy}
                onSend={(text) => act({ kind: 'reply', thread: thread.id, text })}
              />
            </div>
          )}
        </>
      )}
    </Card>
  )
}

/** One comment: who, when, what, and its reactions. `children` go at the end of its header. */
function Said(p: {
  comment: PrComment
  busy: boolean
  act: (action: PrAction) => Promise<boolean>
  empty?: string
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const { comment: c, busy, act } = p
  const react = (reaction: Reaction, on: boolean) =>
    void act({ kind: 'react', id: c.id, reaction, on })
  const missing = (Object.keys(EMOJI) as Reaction[]).filter(
    (r) => !c.reactions.some((x) => x.reaction === r && x.mine)
  )
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2">
      <div className="flex items-center gap-2 text-[13px]">
        <span
          aria-hidden
          className="grid size-5 shrink-0 place-items-center rounded-full bg-default text-[11px] uppercase"
        >
          {c.author.slice(0, 2)}
        </span>
        <span className="font-medium">{c.author}</span>
        {c.verdict && (
          <span
            className={cn(
              'text-[13px] text-muted-foreground',
              c.verdict === 'approved' && 'text-green',
              c.verdict === 'changesRequested' && 'text-red'
            )}
          >
            {verdictText(t, c.verdict)}
          </span>
        )}
        <time dateTime={c.at} className="text-[12px] text-faint">
          {timeAgo(Date.parse(c.at))}
        </time>
        <div className="ml-auto">{p.children}</div>
      </div>
      {c.body.trim() ? (
        <div className="min-w-0 overflow-x-auto [--chat-font-size:13px]">
          <Markdown text={c.body} />
        </div>
      ) : (
        p.empty && <p className="text-[13px] text-faint">{p.empty}</p>
      )}
      <div className="flex flex-wrap gap-1">
        {c.reactions.map((r) => (
          <button
            key={r.reaction}
            type="button"
            disabled={busy}
            aria-pressed={r.mine}
            aria-label={t('pr.reactions', { name: reactionText(t, r.reaction), n: r.count })}
            onClick={() => react(r.reaction, !r.mine)}
            className={cn(
              'flex h-6 items-center gap-1 rounded-full border border-border px-2 text-[12px] hover:bg-accent',
              r.mine && 'border-theme-accent'
            )}
          >
            <span>{EMOJI[r.reaction]}</span>
            <span>{r.count}</span>
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={busy}
              aria-label={t('pr.react')}
              className="flex h-6 items-center rounded-full border border-border px-2 text-faint hover:bg-accent hover:text-foreground"
            >
              <SmilePlusIcon aria-hidden className="size-3.5" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="flex min-w-0">
            {missing.map((r) => (
              <DropdownMenuItem
                key={r}
                aria-label={reactionText(t, r)}
                onSelect={() => react(r, true)}
              >
                {EMOJI[r]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** A box to write in and its button; what was typed stays when it fails. */
function Write(p: {
  label: string
  button: string
  busy: boolean
  onSend: (text: string) => Promise<boolean>
}) {
  const [text, setText] = useState('')
  const send = async () => {
    if (await p.onSend(text.trim())) {
      setText('')
    }
  }
  return (
    <div className="flex items-end gap-2">
      <Textarea
        rows={1}
        value={text}
        aria-label={p.label}
        placeholder={p.label}
        onChange={(e) => setText(e.target.value)}
        className="min-h-0 flex-1 text-[13px]"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={p.busy || !text.trim()}
        onClick={() => void send()}
      >
        {p.button}
      </Button>
    </div>
  )
}
