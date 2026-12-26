/**
 * A permission request: while open, a small card with one muted paragraph
 * saying exactly what the agent wants, one question, and Allow,
 * Always allow in this project and Deny. Once answered (here, from the
 * phone or automatically) it shrinks to one dim line saying what was decided.
 */
import { isTauri } from '@tauri-apps/api/core'
import { useTranslation } from 'react-i18next'
import { CheckIcon, XIcon } from '../../components/icons'
import { Button } from '../../components/ui/button'
import { openLink, type ClientKind, type PermissionDecision, type PlanAnswer } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { DOT } from './format'
import { describePermission } from './permissionText'
import { PlanCard } from './PlanCard'
import { QuestionCard } from './QuestionCard'
import { questionsOf } from './questions'
import { planOf, type Item } from './transcript'

/** Props: the permission item, the session's CLI, and what answering calls. */
type Props = {
  item: Extract<Item, { kind: 'permission' }>
  client: ClientKind
  /** `answers`: what a question got, one list per question. */
  onAnswer: (requestId: string, decision: PermissionDecision, answers?: string[][]) => void
  /** Answers a plan; without it a plan only gets a yes or a no. */
  onPlan?: (requestId: string, answer: PlanAnswer) => void
}

/** The tool name of a request to open a connector's link (`LINK_TOOL` in codex.rs). */
const LINK_TOOL = 'OpenLink'

/** The sentence start and question keys for each kind of request. */
const KEYS = {
  command: ['chat.permission.run', 'chat.permission.askRun'],
  edit: ['chat.permission.edit', 'chat.permission.askEdit'],
  web: ['chat.permission.open', 'chat.permission.askOpen'],
  other: ['chat.permission.use', 'chat.permission.askUse']
} as const

/** Signs before an edit's line counts (symbols, not words). */
const PLUS = '+'
const MINUS = '−'

/** The card, or the answered/expired line. */
export function PermissionCard({ item, client, onAnswer, onPlan }: Props) {
  const { t } = useTranslation()
  const plan = planOf(item.tool, item.input)
  if (plan !== null) {
    return (
      <PlanCard
        item={item}
        plan={plan}
        plain={!onPlan}
        onAnswer={(a) =>
          onPlan
            ? onPlan(item.id, a)
            : onAnswer(item.id, a.kind === 'keepPlanning' ? 'deny' : 'allow')
        }
      />
    )
  }
  const questions = questionsOf(item.tool, item.input)
  if (questions) {
    return (
      <QuestionCard
        item={item}
        questions={questions}
        onAnswer={(a) => (a ? onAnswer(item.id, 'allow', a) : onAnswer(item.id, 'deny'))}
      />
    )
  }
  const name = t(`clients.${client}`)
  const d = describePermission(name, item.tool, item.input)
  // `once`: there is no "always" for it. A connector's link opens when it is allowed.
  const { once, url } = (item.input ?? {}) as { once?: unknown; url?: string }
  const link = item.tool === LINK_TOOL ? url : undefined
  if (item.state === 'open') {
    const [said, ask] = KEYS[d.kind]
    const vars = { client: name, tool: item.tool }
    // "Use {tool}" with no telling field already names the tool: no code after it.
    const showSubject = !(d.kind === 'other' && d.subject === item.tool)
    return (
      <div className="max-w-[520px] rounded-[14px] border border-border bg-surface px-4 py-3.5 focus-within:border-attention/60">
        <p className="text-[15px] leading-[1.55] text-muted-foreground select-text">
          {t(said, vars)}{' '}
          {showSubject && (
            <code
              title={d.detail ?? undefined}
              // Shown whole (an approval must not hide part of what it approves), but
              // a huge command scrolls inside its own box instead of stretching the card.
              className="inline-block max-h-40 max-w-full overflow-auto rounded-[5px] bg-default px-1.5 py-0.5 align-bottom font-mono text-[14px] break-all whitespace-pre-wrap text-foreground"
            >
              {d.subject}
            </code>
          )}
          {d.added !== undefined && (
            <>
              {' '}
              <span className="font-mono text-[14px] text-green">{PLUS + d.added}</span>{' '}
              <span className="font-mono text-[14px] text-red">{MINUS + (d.removed ?? 0)}</span>
            </>
          )}
          {d.reason && <> {t('chat.permission.reason', { reason: d.reason })}</>}
        </p>
        <div className="my-3.5 text-[14px] text-foreground">{t(ask, vars)}</div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              onAnswer(item.id, 'allow')
              if (link && isTauri()) {
                void openLink(link).catch(toastError)
              } else if (link) {
                // On the phone's page.
                window.open(link, '_blank', 'noopener,noreferrer')
              }
            }}
          >
            {t('chat.permission.allow')}
          </Button>
          {!once && (
            <Button variant="outline" size="sm" onClick={() => onAnswer(item.id, 'always_allow')}>
              {t('chat.permission.always')}
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => onAnswer(item.id, 'deny')}>
            {t('chat.permission.deny')}
          </Button>
        </div>
      </div>
    )
  }
  if (item.state === 'expired') {
    return <div className="text-[13px] text-faint">{t('chat.permission.expired')}</div>
  }
  const label =
    item.state === 'denied'
      ? 'chat.permission.denied'
      : item.automatic
        ? 'chat.permission.automatic'
        : item.state === 'always'
          ? 'chat.permission.alwaysAllowed'
          : 'chat.permission.allowed'
  // A command, path or address speaks for itself; any other tool keeps its name.
  const what =
    d.kind !== 'other' || d.subject === item.tool ? d.subject : item.tool + DOT + d.subject
  return (
    <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
      {item.state === 'denied' ? (
        <XIcon className="text-red" />
      ) : (
        <CheckIcon className="text-green" />
      )}
      <span className="min-w-0 truncate">
        {t('chat.permission.answered', { decision: t(label) })}{' '}
        <code title={d.detail ?? what} className="font-mono text-foreground">
          {what}
        </code>
      </span>
    </div>
  )
}
