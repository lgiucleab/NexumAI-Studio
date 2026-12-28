/**
 * The agent's plan, waiting for a yes: the whole plan as Markdown, with "Start the work", "Start
 * and accept edits" and "Keep planning…", which takes what to change. Answered, it stays in the
 * chat as one line that opens to the plan again.
 */
import { isTauri } from '@tauri-apps/api/core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { textSave, type PlanAnswer } from '../../lib/api'
import { cn } from '../../lib/cn'
import { copyText, toastError } from '../../lib/toast'
import { Markdown } from './Markdown'
import type { Item } from './transcript'

/** Props: the request, its plan, and what answering calls. */
type Props = {
  item: Extract<Item, { kind: 'permission' }>
  plan: string
  onAnswer: (answer: PlanAnswer) => void
  /** Only yes and no can be sent (the phone). */
  plain: boolean
}

/** The card while it waits, or the answered line. */
export function PlanCard({ item, plan, onAnswer, plain }: Props) {
  const { t } = useTranslation()
  const [changing, setChanging] = useState(false)
  const [message, setMessage] = useState('')
  if (item.state !== 'open') {
    return <Answered item={item} plan={plan} />
  }
  return (
    <section
      aria-label={t('chat.plan.title')}
      className="rounded-[14px] border border-border bg-surface focus-within:border-attention/60"
    >
      <header className="flex items-center gap-1 border-b border-border py-1.5 pr-2 pl-4">
        <b className="flex-1 font-semibold">{t('chat.plan.title')}</b>
        <Button variant="ghost-muted" size="xs" onClick={() => void copyText(plan)}>
          {t('chat.copy')}
        </Button>
        {isTauri() && (
          <Button
            variant="ghost-muted"
            size="xs"
            onClick={() => void textSave('plan.md', plan).catch(toastError)}
          >
            {t('chat.plan.save')}
          </Button>
        )}
      </header>
      <div className="px-4 py-3">
        <Markdown text={plan} />
      </div>
      <footer className="border-t border-border px-4 py-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onAnswer({ kind: 'start' })}>
            {t('chat.plan.start')}
          </Button>
          {!plain && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onAnswer({ kind: 'startAcceptingEdits' })}
            >
              {t('chat.plan.startEdits')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={plain ? undefined : changing}
            onClick={() =>
              plain ? onAnswer({ kind: 'keepPlanning', message: '' }) : setChanging(!changing)
            }
          >
            {t(plain ? 'chat.plan.keep' : 'chat.plan.keepMore')}
          </Button>
        </div>
        {changing && (
          <form
            className="mt-2.5 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              onAnswer({ kind: 'keepPlanning', message })
            }}
          >
            <Input
              autoFocus
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              aria-label={t('chat.plan.change')}
              placeholder={t('chat.plan.change')}
              className="flex-1"
            />
            <Button type="submit" variant="outline">
              {t('chat.plan.send')}
            </Button>
          </form>
        )}
      </footer>
    </section>
  )
}

/** What was decided, in one line that opens to the plan. */
function Answered({ item, plan }: Pick<Props, 'item' | 'plan'>) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const said = item.answers[0]?.[0]
  const label =
    item.state === 'expired'
      ? t('chat.plan.expired')
      : item.state !== 'denied'
        ? t('chat.plan.approved')
        : said
          ? t('chat.plan.changed', { message: said })
          : t('chat.plan.kept')
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-6 max-w-full items-center gap-1.5 text-left text-[14px] text-muted-foreground hover:text-foreground"
      >
        <span className="min-w-0 truncate">{label}</span>
        <ChevronIcon className={cn('text-faint transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="mt-1.5 rounded-[14px] border border-border bg-surface px-4 py-3">
          <Markdown text={plan} />
        </div>
      )}
    </div>
  )
}
