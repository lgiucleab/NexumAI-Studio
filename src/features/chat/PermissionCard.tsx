/**
 * A permission request: while open, a small card that asks for exactly what
 * the agent wants to do, with its reason, and Allow, Always allow in this
 * project and Deny beside it. Once answered (here, from the
 * phone or automatically) it shrinks to one dim line saying what was decided.
 */
import { isTauri } from '@tauri-apps/api/core'
import { Trans, useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { openLink, type ClientKind, type PermissionDecision, type PlanAnswer } from '../../lib/api'
import { toastError } from '../../lib/toast'
import { DOT } from './format'
import { describePermission } from './permissionText'
import { PlanCard } from './PlanCard'
import { QuestionCard } from './QuestionCard'
import { questionsOf } from './questions'
import { StepRow } from './StepRow'
import { STEP_ICONS } from './ToolRow'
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

/** The question and the icon for each kind of request. */
const KEYS = {
  command: ['chat.permission.run', 'run'],
  edit: ['chat.permission.edit', 'edit'],
  web: ['chat.permission.open', 'page'],
  other: ['chat.permission.use', 'other']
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
  const [ask, kind] = KEYS[d.kind]
  const Icon = STEP_ICONS[kind]
  if (item.state === 'open') {
    // "Use {tool}?" names the tool; what it is used on comes after, unless that is all there is.
    const subject = (d.kind !== 'other' || d.subject !== item.tool) && (
      <code
        title={d.detail ?? undefined}
        // Shown whole (an approval must not hide part of what it approves), but
        // a huge command scrolls inside its own box instead of stretching the card.
        className="inline-block max-h-40 max-w-full overflow-auto rounded-[5px] bg-default px-1.5 py-0.5 align-bottom font-mono text-[13px] break-all whitespace-pre-wrap"
      >
        {d.subject}
      </code>
    )
    return (
      <div className="flex max-w-[640px] flex-wrap items-center gap-x-3 gap-y-2.5 rounded-[14px] border border-input bg-surface px-4 py-3 focus-within:border-attention/60">
        <Icon aria-hidden className="size-4 flex-none text-muted-foreground" />
        <div className="min-w-[210px] flex-1 text-[14px] leading-[1.55] select-text">
          <p>
            {d.kind === 'other' ? (
              <>
                {t(ask, { tool: item.tool })} {subject}
              </>
            ) : (
              <Trans i18nKey={ask} components={{ c: subject || <span /> }} />
            )}
            {d.added !== undefined && (
              <>
                {' '}
                <span className="font-mono text-green">{PLUS + d.added}</span>{' '}
                <span className="font-mono text-red">{MINUS + (d.removed ?? 0)}</span>
              </>
            )}
          </p>
          {d.reason && <p className="text-[13px] text-muted-foreground">{d.reason}</p>}
        </div>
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
    <StepRow
      icon={Icon}
      title={<code className="font-mono text-foreground">{what}</code>}
      hint={d.detail ?? what}
      detail={<span className={item.state === 'denied' ? 'text-red' : undefined}>{t(label)}</span>}
    />
  )
}
