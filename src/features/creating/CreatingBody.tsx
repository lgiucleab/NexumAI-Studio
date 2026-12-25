/**
 * The chat area while its worktree is being made (Phase 4 §6.1.3, Orca's creation panel): the
 * first message as sent, a card with the steps, git's percentage and the time each took, then
 * the messages waiting their turn. A failure shows git's own words with Retry and Dismiss.
 */
import { CheckIcon, CircleIcon, CircleXIcon, LoaderCircleIcon, RotateCwIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Progress } from '../../components/ui/progress'
import { cn } from '../../lib/cn'
import { errorText } from '../../lib/toast'
import { useCreating, type Creation, type Message } from '../../stores/creating'
import { fromPath } from '../chat/Attachments'
import { UserBubble } from '../chat/UserBubble'
import { duration } from '../chat/format'

/** How a step stands. */
type State = 'todo' | 'running' | 'done' | 'failed'

/** The icon of each state. */
const ICONS = {
  todo: <CircleIcon aria-hidden size={12} className="text-faint" />,
  running: <LoaderCircleIcon aria-hidden size={14} className="animate-spin text-primary" />,
  done: <CheckIcon aria-hidden size={14} className="text-faint" />,
  failed: <CircleXIcon aria-hidden size={14} className="text-destructive" />
}

/** The current time, read every second while `on`. */
function useSeconds(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) {
      return
    }
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [on])
  return now
}

/** One step: its icon, name, and on the right its percentage and time. */
function Step({ state, label, detail }: { state: State; label: string; detail?: string }) {
  return (
    <li
      aria-current={state === 'running' ? 'step' : undefined}
      className="flex items-center gap-2.5 py-1"
    >
      <span className="grid w-3.5 flex-none place-items-center">{ICONS[state]}</span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          state === 'todo' && 'text-faint',
          state === 'failed' && 'text-destructive'
        )}
      >
        {label}
      </span>
      {detail && <span className="flex-none text-[12px] text-muted-foreground">{detail}</span>}
    </li>
  )
}

/** A message waiting to be sent, as the chat will show it. */
function Waiting({ message }: { message: Message }) {
  const attachments = message.attachments.flatMap((a) => {
    const file = 'path' in a ? fromPath(a.path) : undefined
    return file && 'name' in file && 'path' in a
      ? [{ name: file.name, mime: file.mime, path: a.path }]
      : []
  })
  return <UserBubble text={message.text} attachments={attachments} />
}

/** The steps card. */
function Steps({ creation: c }: { creation: Creation }) {
  const { t } = useTranslation()
  const { retry, cancel } = useCreating.getState()
  const now = useSeconds(!c.error)
  const working: State = c.error ? 'failed' : 'running'
  const { worktree = now, files } = c.began
  const took = (from: number, to: number) => duration(Math.max(0, to - from))
  const showPercent = c.step === 'worktree' && !c.error && c.percent !== null
  return (
    <div className="rounded-[10px] border border-border bg-card px-3 py-2 text-[13px] text-foreground">
      <ol>
        <Step
          state={c.step === 'worktree' ? working : 'done'}
          label={t('creating.steps.worktree')}
          detail={
            c.step === 'worktree' && c.error
              ? undefined
              : [
                  showPercent && t('creating.percent', { percent: c.percent }),
                  took(worktree, files ?? now)
                ]
                  .filter(Boolean)
                  .join(' · ')
          }
        />
        {showPercent && (
          <Progress
            value={c.percent}
            aria-label={t('creating.steps.worktree')}
            className="my-1 ml-6 h-1 w-[calc(100%-1.5rem)]"
          />
        )}
        {/* Only when the project has files to bring over. */}
        {files !== undefined && (
          <Step
            state={c.step === 'files' ? working : 'todo'}
            label={t('creating.steps.files')}
            detail={c.error ? undefined : took(files, now)}
          />
        )}
        <Step
          state="todo"
          label={t('creating.steps.start', { agent: t(`clients.${c.request.client}`) })}
        />
      </ol>
      {c.error ? (
        <div className="mt-1.5 border-t border-border pt-2">
          <p
            role="alert"
            className="max-h-40 overflow-y-auto break-words whitespace-pre-wrap text-muted-foreground select-text"
          >
            {errorText(c.error)}
          </p>
          <div className="mt-2 flex gap-1.5">
            <Button variant="outline" size="sm" onClick={() => retry(c.id)}>
              <RotateCwIcon aria-hidden />
              {t('creating.retry')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => cancel(c.id)}>
              {t('creating.dismiss')}
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="ghost" size="sm" className="my-1 -ml-3" onClick={() => cancel(c.id)}>
          {t('common.cancel')}
        </Button>
      )}
    </div>
  )
}

/** The messages and the steps card, in the transcript's column. */
export function CreatingBody({ creation }: { creation: Creation }) {
  const { t } = useTranslation()
  const [first, ...later] = creation.messages
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[22px] pt-[18px] pb-[18px]">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-3">
        <Waiting message={first} />
        <Steps creation={creation} />
        {later.map((m, i) => (
          // Only ever added at the end.
          <div key={i} className="flex flex-col items-end gap-0.5 opacity-70">
            <Waiting message={m} />
            <span className="text-[12px] text-faint">{t('creating.queued')}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
