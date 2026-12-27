/**
 * A turn's steps folded into one line. While the turn runs it is open, and the line shimmers with
 * the current step ("Editing a.ts…"); once it ended it closes and reads "Worked for 2m 14s".
 * Inside are the steps and what the turn cost. Settings → Chat can keep it open, or leave only
 * the steps that failed.
 */
import { CircleCheck, LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useChatPrefs } from '../../lib/chat-prefs'
import { AgentRows } from './ActivityViews'
import { DOT, duration } from './format'
import { StepRow } from './StepRow'
import { StepList } from './StepList'
import { isStep, stepKind } from './steps'
import { ToolRow } from './ToolRow'
import { TurnFooter } from './TurnFooter'
import type { Item } from './transcript'

/** The fold, as the user's setting has it until they toggle it. */
export function WorkedFold({ item }: { item: Extract<Item, { kind: 'worked' }> }) {
  const { t } = useTranslation()
  const detail = useChatPrefs((s) => s.toolDetail)
  const failed = item.tools.filter((tool) => tool.isError)
  // While it runs the line stays, so there is a sign of work.
  if (detail === 'hidden' && !item.running) {
    return (
      <div>
        {failed.map((tool) => (
          <ToolRow key={tool.id} tool={tool} />
        ))}
        {item.agents && <AgentRows ids={item.agents} />}
      </div>
    )
  }
  const steps = item.tools.filter(isStep)
  const tool = steps.at(-1)
  const kind = tool ? stepKind(tool) : 'other'
  const now = item.thoughts?.at(-1)?.live
    ? t('chat.thinking')
    : t(`chat.step.${kind}`, { name: tool?.summary ?? '' })
  const counts = [
    steps.length > 0 && t('chat.steps', { count: steps.length }),
    failed.length > 0 && t('chat.failedCount', { n: failed.length })
  ]
  return (
    <StepRow
      icon={item.running ? LoaderCircle : CircleCheck}
      title={
        item.running
          ? now
          : item.durationMs !== null
            ? t('chat.workedFor', { duration: duration(item.durationMs) })
            : t('chat.worked')
      }
      detail={counts.filter(Boolean).join(DOT)}
      tone={item.running ? 'running' : undefined}
      strong
      open={detail === 'open' || (item.running && detail !== 'hidden')}
    >
      <StepList item={item} />
      {item.end && !item.end.isError && <TurnFooter item={item.end} />}
    </StepRow>
  )
}
