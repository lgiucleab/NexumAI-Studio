/**
 * Above the composer of a chat with a goal (`/goal`): what it is, how far the agent is with it,
 * and Pause, Go on and Remove. Its time and tokens stay on screen: it can use a lot of a plan.
 */
import { Target, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import * as api from '../../lib/api'
import { toastError } from '../../lib/toast'
import { noteGoal, useGoals } from './goals'

/** The band; nothing without a goal. `onSend` sends a message, which starts a stopped agent. */
export function GoalBand({
  session,
  onSend
}: {
  session: api.Session
  onSend: (text: string) => void
}) {
  const { t, i18n } = useTranslation()
  const goal = useGoals((s) => s[session.id])
  if (!goal) {
    return null
  }
  const alive = session.status === 'running' || session.status === 'idle'
  // One that was stopped works on nothing, whatever it said last.
  const status = goal.status === 'active' && !alive ? 'paused' : goal.status
  const time = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: 'minute',
    maximumFractionDigits: 0
  }).format(goal.timeUsedSeconds / 60)
  const tokens = new Intl.NumberFormat(i18n.language).format(goal.tokensUsed)
  const step = (s: api.GoalStep) => void api.sessionsGoal(session.id, s).catch(toastError)
  return (
    <div
      role="group"
      aria-label={t('chat.goal.label')}
      className="mx-auto mb-2 flex w-[calc(100%-36px)] max-w-(--chat-content-max-width) items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px]"
    >
      <Target aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold" title={goal.objective}>
          {goal.objective}
        </div>
        <div className="text-muted-foreground tabular-nums">
          {t(`chat.goal.${status}`)} {t('chat.goal.used', { time, tokens })}
        </div>
      </div>
      {status === 'active' ? (
        <Button size="xs" variant="outline" onClick={() => step('pause')}>
          {t('chat.goal.pause')}
        </Button>
      ) : (
        status !== 'complete' && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => (alive ? step('resume') : onSend(`/goal ${goal.objective}`))}
          >
            {t('chat.goal.goOn')}
          </Button>
        )
      )}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={t('chat.goal.remove')}
        title={t('chat.goal.remove')}
        onClick={() => {
          // shortcut: a stopped agent still knows its goal and tells it when it starts again,
          // start it here if that bothers anyone.
          if (alive) {
            step('clear')
          }
          noteGoal(session.id, null)
        }}
      >
        <X aria-hidden />
      </Button>
    </div>
  )
}
