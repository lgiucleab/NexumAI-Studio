/** What a chat changed: the files, one file's lines to comment on, and commit and push. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReviewComment } from '../features/review/comments'
import { commentsPrompt } from '../features/review/prompt'
import type { ClientKind, DiffLine } from '../lib/api'
import { cn } from '../lib/cn'
import { useAnswer, type AskComputer } from './computer'
import { Banner, BigButton, BottomSheet, BOX, Foot, Header, Labelled } from './ui'

/** The changed files of a chat's folder. */
type Changes = {
  /** Null when no branch is checked out. */
  branch: string | null
  ahead: number
  pushed: boolean
  remote: boolean
  /** Files left out, because there are too many. */
  more: number
  files: { path: string; code: string; added: number; removed: number }[]
}
type Change = Changes['files'][number]

/** The files, or the one that is open. `onComments` gets the message for the agent. */
export function ChangesScreen(p: {
  id: string
  client: ClientKind
  ask: AskComputer
  onBack: () => void
  onComments: (text: string) => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<Change | null>(null)
  const [comments, setComments] = useState<ReviewComment[]>([])
  const [sheet, setSheet] = useState(false)
  const [turn, setTurn] = useState(0)
  const [said, setSaid] = useState<string | null>(null)
  const now = useAnswer<Changes>(p.ask, 'changes', { id: p.id }, turn)
  const send = comments.length > 0 && (
    <BigButton onClick={() => p.onComments(commentsPrompt(comments, t))}>
      {t('mobile.sendComments', {
        count: comments.length,
        client: t(`clients.${p.client}`)
      })}
    </BigButton>
  )
  if (open) {
    return (
      <>
        <DiffView
          id={p.id}
          file={open}
          ask={p.ask}
          comments={comments}
          onComments={setComments}
          onBack={() => setOpen(null)}
        />
        {send && <Foot>{send}</Foot>}
      </>
    )
  }
  const count = (now?.files.length ?? 0) + (now?.more ?? 0)
  // A commit that was not pushed can go later too.
  const canPush = now?.remote === true && now.branch !== null
  const toPush = canPush && count === 0 && (now.ahead > 0 || !now.pushed)
  return (
    <>
      <Header
        title={t('mobile.changes')}
        sub={now && `${now.branch ?? t('changes.detached')} · ${t('changes.fileCount', { count })}`}
        onBack={p.onBack}
      />
      <div className="flex-1 overflow-y-auto">
        {said && <Banner>{said}</Banner>}
        {!now && <p className="p-6 text-center text-faint">{t('mobile.loading')}</p>}
        {now && count === 0 && (
          <p className="p-6 text-center text-faint">{t('changes.noChanges')}</p>
        )}
        {now?.files.map((f) => (
          <button
            key={f.path}
            type="button"
            onClick={() => setOpen(f)}
            className="flex min-h-12 w-full items-center gap-3 border-b border-border px-4 py-2 text-left active:bg-default"
          >
            {/* The end of a long path says more than its start. */}
            <span className="min-w-0 flex-1 truncate" dir="rtl">
              <bdi>{f.path}</bdi>
            </span>
            <Lines file={f} />
          </button>
        ))}
        {now !== undefined && now.more > 0 && (
          <p className="p-4 text-[13px] text-muted-foreground">
            {t('mobile.moreFiles', { n: now.more })}
          </p>
        )}
      </div>
      {(send || toPush || (now && count > 0 && now.more === 0)) && (
        <Foot>
          {send}
          {now && count > 0 && now.more === 0 && (
            <BigButton variant={send ? 'outline' : 'default'} onClick={() => setSheet(true)}>
              {t('mobile.commit')}
            </BigButton>
          )}
          {toPush && (
            <BigButton onClick={() => setSheet(true)}>
              {t('mobile.pushTo', { branch: now.branch })}
            </BigButton>
          )}
        </Foot>
      )}
      {sheet && now && (
        <CommitSheet
          id={p.id}
          now={now}
          canPush={canPush}
          ask={p.ask}
          onClose={() => setSheet(false)}
          onDone={(text) => {
            setSheet(false)
            setSaid(text)
            setTurn((n) => n + 1)
          }}
        />
      )}
    </>
  )
}

/** "+2 −1" of a file. */
function Lines({ file }: { file: Change }) {
  const { t } = useTranslation()
  return (
    <span className="flex-none text-[12px] tabular-nums">
      {file.added > 0 && <span className="text-green">{t('pr.added', { n: file.added })}</span>}{' '}
      {file.removed > 0 && <span className="text-red">{t('pr.removed', { n: file.removed })}</span>}
    </span>
  )
}

/** The step before anything is committed or pushed. `onDone` gets what was done, in words. */
function CommitSheet(p: {
  id: string
  now: Changes
  canPush: boolean
  ask: AskComputer
  onClose: () => void
  onDone: (said: string | null) => void
}) {
  const { t } = useTranslation()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const { branch, files } = p.now
  const commits = files.length > 0
  const run = async (push: boolean) => {
    setBusy(true)
    // The answer to both is null; undefined is a refusal, which is shown already.
    const args = { id: p.id, message, paths: files.map((f) => f.path) }
    const committed = !commits || (await p.ask('commit', args)) !== undefined
    const pushed = committed && push && (await p.ask('push', { id: p.id })) !== undefined
    if (committed && (commits || pushed)) {
      const said = !pushed ? 'committed' : commits ? 'committedPushed' : 'pushed'
      p.onDone(t(`mobile.${said}`))
    } else {
      p.onDone(null)
    }
  }
  return (
    <BottomSheet
      title={
        commits
          ? t('mobile.commitTitle', { count: files.length })
          : t('mobile.pushTitle', { branch })
      }
      onClose={p.onClose}
    >
      {commits && (
        <Labelled label={t('mobile.text')}>
          <textarea
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className={BOX}
          />
        </Labelled>
      )}
      {p.canPush && (
        <BigButton disabled={busy || (commits && !message.trim())} onClick={() => void run(true)}>
          {t(commits ? 'mobile.commitPush' : 'mobile.pushTo', { branch })}
        </BigButton>
      )}
      {commits && (
        <BigButton
          variant={p.canPush ? 'outline' : 'default'}
          disabled={busy || !message.trim()}
          onClick={() => void run(false)}
        >
          {t('mobile.commitOnly')}
        </BigButton>
      )}
      <BigButton variant="ghost" onClick={p.onClose}>
        {t('common.cancel')}
      </BigButton>
    </BottomSheet>
  )
}

/** The changed lines of `file`; a tap on one writes a comment under it. */
function DiffView(p: {
  id: string
  file: Change
  ask: AskComputer
  comments: ReviewComment[]
  onComments: (all: ReviewComment[]) => void
  onBack: () => void
}) {
  const { t } = useTranslation()
  const { path } = p.file
  const [at, setAt] = useState<number | null>(null)
  const diff = useAnswer<{ binary: boolean; lines: DiffLine[]; cut: boolean }>(p.ask, 'diff', {
    id: p.id,
    path
  })
  const slash = path.lastIndexOf('/')
  /** The comment on `l`, if there is one. */
  const on = (l: DiffLine) =>
    p.comments.find(
      (c) =>
        c.path === path && c.line === (l.new ?? l.old) && (c.side === 'old') === (l.new === null)
    )
  const put = (l: DiffLine, i: number, text: string) => {
    const before = on(l)
    const rest = p.comments.filter((c) => c !== before)
    const around = [diff?.lines[i - 1]?.text ?? null, diff?.lines[i + 1]?.text ?? null]
    const comment = {
      id: before?.id ?? crypto.randomUUID(),
      path,
      side: l.new === null ? ('old' as const) : ('new' as const),
      line: l.new ?? l.old ?? 1,
      code: l.text,
      around: around as ReviewComment['around'],
      text
    }
    p.onComments(text.trim() ? [...rest, comment] : rest)
    setAt(null)
  }
  return (
    <>
      <Header
        title={path.slice(slash + 1)}
        sub={
          <>
            {slash > 0 && path.slice(0, slash)} <Lines file={p.file} />
          </>
        }
        onBack={p.onBack}
      />
      <div className="flex-1 overflow-y-auto py-2">
        {!diff && <p className="p-6 text-center text-faint">{t('mobile.loading')}</p>}
        {diff?.binary && <p className="p-6 text-center text-faint">{t('review.binary')}</p>}
        {diff?.lines.map((l, i) => {
          const comment = on(l)
          const n = l.new ?? l.old
          return (
            <div key={`${l.kind}${n}`}>
              <button
                type="button"
                aria-label={t('review.comment', { line: n })}
                aria-describedby={`l${i}`}
                onClick={() => setAt(at === i ? null : i)}
                className={cn(
                  'flex w-full gap-2 px-2 py-1 text-left font-mono text-[12px]',
                  l.kind === '+' && 'bg-green/10',
                  l.kind === '-' && 'bg-red/10'
                )}
              >
                <span className="w-8 flex-none text-right text-faint">{n}</span>
                <span className="w-2 flex-none">{l.kind}</span>
                <span id={`l${i}`} className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                  {l.text}
                </span>
              </button>
              {comment && at !== i && (
                <button
                  type="button"
                  onClick={() => setAt(i)}
                  className="mx-3 my-1.5 block w-[calc(100%-24px)] rounded-xl border border-border bg-default px-3 py-2 text-left"
                >
                  {comment.text}
                  <span className="block text-[12px] text-muted-foreground">
                    {t('review.yourComment', { line: n })}
                  </span>
                </button>
              )}
              {at === i && <CommentBox start={comment?.text ?? ''} onSave={(x) => put(l, i, x)} />}
            </div>
          )
        })}
        {diff?.cut && <p className="px-4 py-2 text-[13px]">{t('mobile.cut')}</p>}
        {diff && diff.lines.length > 0 && (
          <p className="px-4 py-2 text-[13px] text-muted-foreground">{t('mobile.tapLine')}</p>
        )}
      </div>
    </>
  )
}

/** Where a comment is written; saved empty, it goes away. */
function CommentBox({ start, onSave }: { start: string; onSave: (text: string) => void }) {
  const { t } = useTranslation()
  const [text, setText] = useState(start)
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <textarea
        rows={2}
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t('review.commentPlaceholder')}
        aria-label={t('review.commentPlaceholder')}
        className={BOX}
      />
      <BigButton variant="outline" onClick={() => onSave(text)}>
        {t(start ? 'common.save' : 'review.addComment')}
      </BigButton>
    </div>
  )
}
