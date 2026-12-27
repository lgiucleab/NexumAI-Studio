/** How full a chat's context is: a ring with its percentage, and the numbers on hover. */
import { useTranslation } from 'react-i18next'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '../../components/ui/hover-card'
import { Progress } from '../../components/ui/progress'
import { kTokens } from './format'
import type { ContextUse } from './transcript'

const R = 6
const LENGTH = 2 * Math.PI * R

/** The ring. */
export function ContextRing({ use }: { use: ContextUse }) {
  const { t } = useTranslation()
  const full = Math.min(1, use.used / use.total)
  const pct = Math.round((use.used / use.total) * 100)
  const percent = `${pct}%`
  const amount = `${kTokens(use.used)} / ${kTokens(use.total)}`
  return (
    <HoverCard openDelay={200}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          aria-label={t('chat.context', { pct })}
          className="flex h-6 items-center gap-1 rounded-md px-1 text-[12px] text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <svg viewBox="0 0 16 16" width={16} height={16} fill="none" strokeWidth={2} aria-hidden>
            <circle cx={8} cy={8} r={R} stroke="var(--color-input)" />
            <circle
              cx={8}
              cy={8}
              r={R}
              stroke="var(--color-primary)"
              strokeLinecap="round"
              strokeDasharray={`${full * LENGTH} ${LENGTH}`}
              transform="rotate(-90 8 8)"
            />
          </svg>
          {percent}
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" className="w-60 p-3 text-[13px] tabular-nums">
        <p className="flex justify-between">
          <b className="font-medium">{t('chat.contextTitle')}</b>
          <span className="text-muted-foreground">{amount}</span>
        </p>
        <Progress value={full * 100} className="my-2 h-1.5" />
        <p className="flex justify-between">
          <span className="text-muted-foreground">{t('chat.contextLeft')}</span>
          {kTokens(Math.max(0, use.total - use.used))}
        </p>
      </HoverCardContent>
    </HoverCard>
  )
}
