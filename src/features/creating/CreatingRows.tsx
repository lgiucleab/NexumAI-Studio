/**
 * The sidebar rows of a project's chats being created (Phase 4 §6.1.3): a spinner with git's
 * percentage, or a red mark with the reason it failed. Clicking one opens it; its × (shown on
 * hover and focus, always once it failed) stops it and gives the message back.
 */
import { LoaderCircleIcon, TriangleAlertIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { XIcon } from '../../components/icons'
import { cn } from '../../lib/cn'
import { errorText } from '../../lib/toast'
import { focusedContent, useApp } from '../../stores/app'
import { useCreating, type Creation } from '../../stores/creating'

/** One row. */
function Row({ creation: c }: { creation: Creation }) {
  const { t } = useTranslation()
  const active = useApp((s) => {
    const shown = focusedContent(s)
    return shown?.kind === 'creating' && shown.id === c.id
  })
  const color = useApp((s) => s.accounts.find((a) => a.id === c.request.accountId)?.color)
  const { title } = c.request
  const doing = t(c.step === 'files' ? 'creating.copying' : 'creating.working')
  const line = c.error
    ? t('creating.failed', { reason: errorText(c.error) })
    : c.step === 'worktree' && c.percent !== null
      ? `${doing} · ${t('creating.percent', { percent: c.percent })}`
      : doing
  return (
    <div className="group relative mx-2 my-px">
      <button
        type="button"
        onClick={() => void useApp.getState().open({ kind: 'creating', id: c.id })}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-[7px] border border-transparent py-1.5 pr-8 pl-2.5 text-left',
          active ? 'border-input bg-default' : 'hover:bg-default/60'
        )}
      >
        {c.error ? (
          <TriangleAlertIcon aria-hidden size={14} className="flex-none text-destructive" />
        ) : (
          <LoaderCircleIcon
            aria-hidden
            size={14}
            className="flex-none animate-spin text-muted-foreground"
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center">
            <span className="truncate">{title}</span>
            <span
              className="ml-1.5 inline-block h-[7px] w-[7px] flex-none rounded-full"
              style={{ background: color }}
            />
          </span>
          <span
            title={c.error ? line : undefined}
            className={cn(
              'block truncate text-[12px]',
              c.error ? 'text-destructive' : 'text-faint'
            )}
          >
            {line}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label={t(c.error ? 'creating.dismissNamed' : 'creating.cancelNamed', { title })}
        onClick={() => useCreating.getState().cancel(c.id)}
        className={cn(
          'absolute top-1/2 right-1.5 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-faint group-hover:opacity-100 hover:bg-default hover:text-foreground focus-visible:opacity-100',
          !c.error && 'opacity-0'
        )}
      >
        <XIcon aria-hidden width={11} height={11} />
      </button>
      {/* Said once per change, without the percentages. */}
      <span role="status" className="sr-only">
        {c.error ? line : doing}
      </span>
    </div>
  )
}

/** The rows of `projectId`, in the order they were started. */
export function CreatingRows({ projectId }: { projectId: string }) {
  const creations = useCreating(
    useShallow((s) => Object.values(s.list).filter((c) => c.request.projectId === projectId))
  )
  return creations.map((c) => <Row key={c.id} creation={c} />)
}
