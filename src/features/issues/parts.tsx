/** Small parts of the Tasks page: a compact picker, the way to an issue's work, and a failure. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, Diamond, Plug } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { EmptyState } from '../../components/ui/empty-state'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../components/ui/select'
import type { ApiError, IssueSource } from '../../lib/api'
import { cn } from '../../lib/cn'
import { errorText } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { runInTerminal, workOn } from './work'

/** A small select without a visible label. */
export function Pick({
  label,
  value,
  options,
  onChange,
  disabled,
  className
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange: (value: string) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger size="sm" aria-label={label} className={cn('max-w-48', className)}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** "Has a worktree", which opens its chat; `children` while no chat has the issue. */
export function Work({ url, children }: { url: string | null; children?: ReactNode }) {
  const { t } = useTranslation()
  const chat = useApp((s) => workOn(s.sessions, url))
  if (!chat) {
    return children
  }
  return (
    <button
      type="button"
      onClick={() => void useApp.getState().open({ kind: 'session', id: chat.id, view: 'chat' })}
      className="inline-flex h-6 items-center gap-1 rounded-sm text-[13px] whitespace-nowrap text-attention-text hover:underline"
    >
      <Diamond className="size-2 fill-current" aria-hidden="true" />
      {t('issues.hasWorktree')}
    </button>
  )
}

/** Failures that signing in or installing something solves. */
const NEEDS_SETUP = ['issues.signed_out', 'issues.no_glab', 'gh.missing']

/** Why a list is not there, and what to do about it. */
export function Failure({
  error,
  source,
  projectId,
  onRetry
}: {
  error: ApiError
  source: IssueSource
  projectId: string
  onRetry: () => void
}) {
  const { t } = useTranslation()
  if (NEEDS_SETUP.includes(error.code)) {
    return (
      <EmptyState
        icon={Plug}
        title={t('issues.connect', { source: t(`issues.sources.${source}`) })}
        description={errorText(error)}
        action={{
          label: t('issues.openSettings'),
          run: () => useSettings.getState().show('connections')
        }}
      />
    )
  }
  // gh names the command that gives it the right it lacks: `gh auth refresh -s read:project`.
  // Moving cards needs the right to write too.
  const lacksRight = source === 'github' && error.message.includes('gh auth refresh')
  return (
    <EmptyState icon={CircleAlert} title={t('issues.failed')} description={errorText(error)}>
      <div className="flex gap-2">
        {lacksRight && (
          <Button
            size="sm"
            onClick={() => void runInTerminal(projectId, 'gh auth refresh -s project')}
          >
            {t('issues.allow')}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={onRetry}>
          {t('issues.retry')}
        </Button>
      </div>
    </EmptyState>
  )
}
