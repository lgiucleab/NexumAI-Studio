/**
 * Smaller pieces of the Source Control panel (Orca's): the branch row with
 * the PR link and ahead/behind, the inline Create PR composer, and the card a
 * failed commit or push leaves (title, Hook/Lint pill, first lines, Details).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { toastPrOpened } from './prToast'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { GitPullRequestArrowIcon, SparklesIcon, XIcon } from 'lucide-react'
import { BranchIcon } from '../../components/icons'
import * as api from '../../lib/api'
import type { GitStatus, GitTarget, PrInfo, Session } from '../../lib/api'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { askToSend, fence } from '../send/send'
import { failureKind } from './rows'
import type { Scm } from './useScm'

/** The dot color per checks state. */
const DOT = { none: 'bg-faint', pending: 'bg-primary', passing: 'bg-green', failing: 'bg-red' }

/** Branch, then the PR link (its dot is the checks) or Create PR, then ↑/↓. */
export function BranchRow({
  st,
  pr,
  onCreate
}: {
  st: GitStatus
  pr: PrInfo | null
  onCreate?: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center gap-1.5 px-3.5 py-1 font-mono text-[13px] text-muted-foreground">
      <BranchIcon />
      <span className="truncate">{st.branch ?? t('changes.detached')}</span>
      {pr ? (
        <Tip label={`${t('scm.pr.link', { n: pr.number })} · ${checksText(t, pr)}`}>
          <button
            type="button"
            onClick={() => void api.openLink(pr.url)}
            className="flex shrink-0 items-center gap-1 underline underline-offset-2 hover:text-foreground"
          >
            <span className={cn('size-1.5 rounded-full', DOT[pr.checks])} />
            {t('scm.pr.link', { n: pr.number })}
          </button>
        </Tip>
      ) : (
        onCreate && (
          <button
            type="button"
            onClick={onCreate}
            className="shrink-0 rounded border border-input px-1.5 font-sans text-[11.5px] hover:text-foreground"
          >
            {t('scm.pr.submit')}
          </button>
        )
      )}
      {st.upstream && (
        <span className="ml-auto flex shrink-0 gap-1.5 text-[12px]">
          <span aria-label={t('scm.ahead', { n: st.ahead })}>
            {t('scm.aheadShort', { n: st.ahead })}
          </span>
          <span aria-label={t('scm.behind', { n: st.behind })}>
            {t('scm.behindShort', { n: st.behind })}
          </span>
        </span>
      )}
    </div>
  )
}

/** "PR #4 · Checks passed"'s second half. */
function checksText(t: TFunction, pr: PrInfo): string {
  const text = {
    none: t('scm.pr.checks.none'),
    pending: t('scm.pr.checks.pending'),
    passing: t('scm.pr.checks.passing'),
    failing: t('scm.pr.checks.failing')
  }
  return text[pr.checks]
}

/** The inline Create PR composer, in place of the commit box. */
export function PrComposer({
  target,
  st,
  session,
  scm
}: {
  target: GitTarget
  st: GitStatus
  session: Session | undefined
  scm: Scm
}) {
  const { t } = useTranslation()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [base, setBase] = useState(scm.base ?? '')
  const [draft, setDraft] = useState(false)
  const [writing, setWriting] = useState(false)
  const pushFirst = !st.upstream || st.ahead > 0
  const why =
    title.trim() === '' ? t('scm.pr.needTitle') : base.trim() === '' ? t('scm.pr.needBase') : null
  const field =
    'w-full rounded-md border border-input bg-transparent px-2 py-1 text-[13px] text-foreground outline-none placeholder:text-faint focus:border-attention'
  const submit = async () => {
    let url = ''
    const ok = await scm.run('createPr', async () => {
      url = await api.scmPrCreate(target, { title, body, base, draft })
    })
    if (ok) {
      toastPrOpened(url)
      scm.setComposer(false)
      await scm.loadPr()
    }
  }
  return (
    <div className="mx-3 my-1.5 flex flex-col gap-1.5 rounded-lg border border-input p-2.5">
      <div className="flex items-center gap-1.5 text-[13px] font-semibold">
        <GitPullRequestArrowIcon className="size-3.5" />
        {t('scm.pr.heading')}
        {session && (
          <button
            type="button"
            disabled={writing || base.trim() === ''}
            onClick={() => {
              setWriting(true)
              void api
                .scmWritePr(session.id, base, target.repo)
                .then((text) => {
                  const [first, ...rest] = text.trim().split('\n')
                  setTitle(first.replace(/^#+\s*/, ''))
                  setBody(rest.join('\n').trim())
                })
                .catch(() => undefined)
                .finally(() => setWriting(false))
            }}
            className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-normal text-muted-foreground hover:bg-default disabled:opacity-40"
          >
            <SparklesIcon className="size-3" />
            {writing ? t('scm.generating') : t('scm.pr.generate')}
          </button>
        )}
      </div>
      <input
        aria-label={t('scm.pr.title')}
        placeholder={t('scm.pr.title')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className={field}
      />
      <textarea
        aria-label={t('scm.pr.body')}
        placeholder={t('scm.pr.body')}
        value={body}
        rows={4}
        onChange={(e) => setBody(e.target.value)}
        className={cn(field, 'resize-none')}
      />
      <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        {t('scm.pr.base')}
        <input
          aria-label={t('scm.pr.base')}
          value={base}
          onChange={(e) => setBase(e.target.value)}
          className={cn(field, 'flex-1 font-mono')}
        />
      </label>
      <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Checkbox checked={draft} onCheckedChange={(v) => setDraft(v === true)} />
        {t('scm.pr.draft')}
      </label>
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={() => scm.setComposer(false)}
          className="rounded-[7px] border border-input bg-default px-2.5 py-1 text-[13px]"
        >
          {t('scm.pr.cancel')}
        </button>
        <Tip label={why ?? (pushFirst ? t('scm.pr.pushSubmit') : t('scm.pr.submit'))}>
          <span tabIndex={why ? 0 : -1}>
            <button
              type="button"
              disabled={!!why || scm.busy !== null}
              onClick={() => void submit()}
              className="rounded-[7px] bg-primary px-2.5 py-1 text-[13px] font-semibold text-primary-foreground disabled:opacity-40"
            >
              {scm.busy === 'createPr'
                ? t('scm.pr.creating')
                : pushFirst
                  ? t('scm.pr.pushSubmit')
                  : t('scm.pr.submit')}
            </button>
          </span>
        </Tip>
      </div>
    </div>
  )
}

/** The card a failed operation leaves: title, Hook/Lint pill, first lines, Details. */
export function FailureCard({
  op,
  text,
  onDismiss,
  repo,
  fix
}: {
  op: string | null
  text: string
  onDismiss: () => void
  /** The repository that failed, when several are listed. */
  repo?: string
  /** Where a refused commit was tried and its message, to offer "Fix with AI". */
  fix?: { target: GitTarget; message: string }
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const kind = op === 'commit' ? failureKind(text) : null
  const lines = text.split('\n')
  const title =
    op === 'commit'
      ? t('scm.failure.commit')
      : op === 'push' || op === 'publish' || op === 'forcePush'
        ? t('scm.failure.push')
        : t('scm.failure.other')
  /** Shows the message about a refused commit. */
  const ask = () => {
    if (!fix) {
      return
    }
    const { target, message } = fix
    askToSend({
      title: t('ci.hookTitle'),
      hint: t('ci.hookHint'),
      text: [
        t('ci.hookPrompt'),
        target.repo && t('ci.inRepo', { repo: target.repo }),
        message.trim() && t('ci.hookMessage', { message: message.trim() }),
        fence('output', text)
      ]
        .filter(Boolean)
        .join('\n\n'),
      target
    })
  }
  return (
    <div className="mx-3 mt-2.5 flex flex-col gap-1 rounded-md border border-red/40 bg-red/5 p-2 text-[12.5px]">
      <div className="flex items-center gap-1.5 font-semibold text-red">
        {[repo, title].filter(Boolean).join(' · ')}
        {kind && (
          <span className="rounded-full border border-red/40 px-1.5 text-[11px] font-normal">
            {kind === 'lint' ? t('scm.failure.lint') : t('scm.failure.hook')}
          </span>
        )}
        <button
          type="button"
          aria-label={t('scm.failure.dismiss')}
          onClick={onDismiss}
          className="ml-auto text-faint hover:text-foreground"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <pre className="font-mono text-[12px] break-words whitespace-pre-wrap text-red">
        {open ? text : lines.slice(0, 3).join('\n')}
      </pre>
      <div className="flex items-center gap-2.5">
        {op === 'commit' && fix && (
          <Button type="button" variant="outline" size="xs" onClick={ask}>
            <SparklesIcon aria-hidden />
            {t('ci.fix')}
          </Button>
        )}
        {lines.length > 3 && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            className="text-[12px] text-muted-foreground underline"
          >
            {open ? t('scm.failure.hide') : t('scm.failure.details')}
          </button>
        )}
      </div>
    </div>
  )
}
