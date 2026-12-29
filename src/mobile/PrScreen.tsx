/** The pull request of a chat's branch: what it says, its checks, a comment, and the merge. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Markdown } from '../features/chat/Markdown'
import type { MergeMethod, PrInfo, PrMerge } from '../lib/bindings'
import { useAnswer, type AskComputer } from './computer'
import { BigButton, BottomSheet, BOX, clock, Foot, Header, SendButton } from './ui'

/** What the computer tells of it. */
type Pr = {
  pr: PrInfo
  branch: string
  body: string
  comments: { id: string; author: string; body: string; at: string }[]
  added: number
  removed: number
  merge: PrMerge
}

/** The pull request; one that is not there says so. */
export function PrScreen(p: { id: string; ask: AskComputer; onBack: () => void }) {
  const { t, i18n } = useTranslation()
  const [turn, setTurn] = useState(0)
  const [comment, setComment] = useState('')
  const [merging, setMerging] = useState(false)
  const [busy, setBusy] = useState(false)
  const page = useAnswer<Pr | null>(p.ask, 'pr', { id: p.id }, turn)

  /** Does `what`, then reads the page again; true when it was done. */
  const act = async (what: string, args: object) => {
    setBusy(true)
    const done = (await p.ask(what, { id: p.id, ...args })) !== undefined
    setBusy(false)
    setTurn((n) => n + 1)
    return done
  }
  if (!page) {
    return (
      <>
        <Header title={t('pr.title')} onBack={p.onBack} />
        <p className="flex-1 p-6 text-center text-faint">
          {t(page === null ? 'mobile.noPr' : 'mobile.loading')}
        </p>
      </>
    )
  }
  const { pr, merge } = page
  const n = pr.number
  const place = `${pr.base} ← ${page.branch} · ${t('pr.added', { n: page.added })} ${t('pr.removed', { n: page.removed })}`
  const written = (c: Pr['comments'][number]) =>
    `${c.author} · ${clock(Date.parse(c.at), i18n.language)}`
  const failed = pr.runs.filter((r) => r.state === 'failing').length
  return (
    <>
      <Header
        title={pr.title}
        sub={`${t('mobile.prNumber', { n })} · ${t(`mobile.prState.${pr.state}`)}`}
        onBack={p.onBack}
      />
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        {pr.checks !== 'none' && (
          <p
            className={
              pr.checks === 'failing' ? 'text-red' : pr.checks === 'passing' ? 'text-green' : ''
            }
          >
            {pr.checks === 'failing'
              ? t('pr.failed', { n: failed })
              : t(pr.checks === 'passing' ? 'mobile.checksPassed' : 'pr.running')}
          </p>
        )}
        <p className="text-[13px] text-muted-foreground">{place}</p>
        {merge.conflicts && <p className="text-red">{t('pr.conflicts', { base: pr.base })}</p>}
        {page.body ? <Markdown text={page.body} /> : <p>{t('pr.noDescription')}</p>}
        {page.comments.map((c) => (
          <article key={c.id} className="rounded-xl border border-border px-3.5 py-2.5">
            <p className="text-[12px] text-muted-foreground">{written(c)}</p>
            <Markdown text={c.body} />
          </article>
        ))}
      </div>
      <Foot>
        <div className="flex items-end gap-2">
          <textarea
            rows={1}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t('mobile.writeComment')}
            aria-label={t('mobile.writeComment')}
            className={`${BOX} field-sizing-content max-h-32 min-h-11 flex-1 rounded-[22px]`}
          />
          <SendButton
            label={t('mobile.sendComment')}
            disabled={busy || !comment.trim()}
            onClick={async () => (await act('prComment', { text: comment })) && setComment('')}
          />
        </div>
        {merge.ready && !merge.queue && pr.state === 'open' && (
          <BigButton variant="outline" disabled={busy} onClick={() => setMerging(true)}>
            {t('mobile.merge')}
          </BigButton>
        )}
      </Foot>
      {merging && (
        <BottomSheet title={t('mobile.mergeTitle', { n })} onClose={() => setMerging(false)}>
          <p className="text-muted-foreground">{t('mobile.mergeBody', { base: pr.base })}</p>
          {merge.methods.map((method: MergeMethod, i) => (
            <BigButton
              key={method}
              variant={i === 0 ? 'default' : 'outline'}
              disabled={busy}
              onClick={async () => {
                await act('prMerge', { method, head: merge.head })
                setMerging(false)
              }}
            >
              {t(`stack.method.${method}`)}
            </BigButton>
          ))}
          <BigButton variant="ghost" onClick={() => setMerging(false)}>
            {t('common.cancel')}
          </BigButton>
        </BottomSheet>
      )}
    </>
  )
}
