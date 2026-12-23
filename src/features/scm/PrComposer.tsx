/**
 * The inline Create PR composer, in place of the commit box: title, description (or written by
 * the chat's CLI), base, draft, and whether it goes on top of the base's own pull request.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitPullRequestArrowIcon, SparklesIcon } from 'lucide-react'
import { toast } from 'sonner'
import * as api from '../../lib/api'
import type { ApiError, GitStatus, GitTarget, Session, StackParent } from '../../lib/api'
import { Checkbox } from '../../components/ui/checkbox'
import { Tip } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { errorText, toastError } from '../../lib/toast'
import { toastPrOpened } from './prToast'
import type { Scm } from './useScm'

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
  /** The base's own open pull request, which this one can go on top of. */
  const [parent, setParent] = useState<StackParent | null>(null)
  const [stacked, setStacked] = useState(true)
  useEffect(() => {
    let current = true
    setParent(null)
    // Not for every letter typed.
    const timer = setTimeout(() => {
      if (base.trim()) {
        void api.scmStackParent(target, base.trim()).then(
          (p) => current && setParent(p),
          () => undefined
        )
      }
    }, 300)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [target, base])
  const pushFirst = !st.upstream || st.ahead > 0
  const why =
    title.trim() === '' ? t('scm.pr.needTitle') : base.trim() === '' ? t('scm.pr.needBase') : null
  const label =
    parent && stacked ? t('stack.create') : pushFirst ? t('scm.pr.pushSubmit') : t('scm.pr.submit')
  const field =
    'w-full rounded-md border border-input bg-transparent px-2 py-1 text-[13px] text-foreground outline-none placeholder:text-faint focus:border-attention'
  const submit = async () => {
    let url = ''
    const ok = await scm.run('createPr', async () => {
      url = await api.scmPrCreate(target, { title, body, base, draft })
    })
    if (ok) {
      toastPrOpened(url)
      const number = Number(/\/(\d+)\/?$/.exec(url)?.[1])
      if (parent && stacked && number) {
        await api
          .scmStackAdd(target, parent.number, number)
          .catch((e: ApiError) => toast.error(t('stack.notAdded'), { description: errorText(e) }))
      }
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
                .catch((e: ApiError) => e.code !== 'task.stopped' && toastError(e))
                .finally(() => setWriting(false))
            }}
            className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-normal text-muted-foreground hover:bg-default disabled:opacity-40"
          >
            <SparklesIcon className="size-3" />
            {writing ? t('scm.generating') : t('scm.pr.generate')}
          </button>
        )}
      </div>
      {st.files.length > 0 && (
        <p className="text-[12px] text-warn-text">
          {t('scm.pr.leftOut', { count: st.files.length })}
        </p>
      )}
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
      {parent && (
        <label className="flex items-center gap-2 text-[12.5px]">
          <Checkbox checked={stacked} onCheckedChange={(v) => setStacked(v === true)} />
          <span className="shrink-0">{t('stack.on', { n: parent.number })}</span>
          <span className="truncate text-faint">{parent.title}</span>
        </label>
      )}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={() => scm.setComposer(false)}
          className="rounded-[7px] border border-input bg-default px-2.5 py-1 text-[13px]"
        >
          {t('scm.pr.cancel')}
        </button>
        <Tip label={why ?? label}>
          <span tabIndex={why ? 0 : -1}>
            <button
              type="button"
              disabled={!!why || scm.busy !== null}
              onClick={() => void submit()}
              className="rounded-[7px] bg-primary px-2.5 py-1 text-[13px] font-semibold text-primary-foreground disabled:opacity-40"
            >
              {scm.busy === 'createPr' ? t('scm.pr.creating') : label}
            </button>
          </span>
        </Tip>
      </div>
    </div>
  )
}
