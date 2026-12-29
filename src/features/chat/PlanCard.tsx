/**
 * The agent's plan, waiting for a yes: the whole plan as Markdown, with "Start the work", "Start
 * and accept edits" and "Keep planning…", which takes what to change. Answered, it stays in the
 * chat as one line that opens to the plan again.
 */
import { isTauri } from '@tauri-apps/api/core'
import { Route } from 'lucide-react'
import { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { textSave, type PlanAnswer } from '../../lib/api'
import { modeAllowed, usePolicyText } from '../../lib/policy'
import { copyText, toastError } from '../../lib/toast'
import { ChatAgents, StepMarks } from './ActivityViews'
import { Markdown } from './Markdown'
import { StepRow } from './StepRow'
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
  const setBy = usePolicyText()
  // Only Claude sends plans; carrying one out takes it out of plan mode.
  const mayStart = modeAllowed('claude', null)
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
          <Button size="sm" disabled={!mayStart} onClick={() => onAnswer({ kind: 'start' })}>
            {t('chat.plan.start')}
          </Button>
          {!plain && modeAllowed('claude', 'acceptEdits') && (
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
        {!mayStart && <p className="mt-2 text-xs text-warning">{setBy}</p>}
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

/** What was decided and how much of it is done, in one line that opens to the steps and the plan. */
function Answered({ item, plan }: Pick<Props, 'item' | 'plan'>) {
  const { t } = useTranslation()
  const steps = useContext(ChatAgents).plans[item.id] ?? []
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
    <StepRow
      icon={Route}
      title={label}
      strong
      detail={
        steps.length > 0 &&
        t('chat.plan.done', {
          done: steps.filter((s) => s.state === 'done').length,
          total: steps.length
        })
      }
    >
      {steps.length > 0 && <StepMarks steps={steps} />}
      <div className="mt-1 rounded-[14px] border border-border bg-surface px-4 py-3">
        <Markdown text={plan} />
      </div>
    </StepRow>
  )
}
