/**
 * Above a new worktree chat whose first message waits for setup: "Waiting for setup…" with
 * Open Setup while it runs; after a failure, the exit code with Open Setup and Start anyway.
 */
import { Button } from '@/components/ui/button'
import { LoaderCircleIcon, XCircleIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useHooks } from '../../stores/hooks'

/** The note for `sessionId`; nothing unless a message is held for its setup. */
export function SetupNotice({ sessionId }: { sessionId: string }) {
  const { t } = useTranslation()
  const held = useHooks((s) => !!s.pending[sessionId])
  const run = useHooks((s) => s.setup[sessionId])
  const openSetup = useHooks((s) => s.openSetup)
  const startAnyway = useHooks((s) => s.startAnyway)
  if (!held || !run || run.state === 'done') {
    return null
  }
  const open = (
    <Button variant="link" size="sm" className="ml-auto" onClick={() => void openSetup(sessionId)}>
      {t('hooks.openSetup')}
    </Button>
  )
  if (run.state === 'running') {
    return (
      <div
        role="status"
        className="mx-[18px] my-2.5 flex items-center gap-2.5 rounded-[10px] border border-border bg-card px-3 py-2 text-[13px] text-foreground"
      >
        <LoaderCircleIcon aria-hidden size={14} className="flex-none animate-spin text-primary" />
        <span>{t('hooks.waiting')}</span>
        {open}
      </div>
    )
  }
  return (
    <div
      role="alert"
      className="mx-[18px] my-2.5 flex items-center gap-2.5 rounded-[10px] border border-destructive/40 bg-card px-3 py-2 text-[13px] text-foreground"
    >
      <XCircleIcon aria-hidden size={14} className="flex-none text-destructive" />
      <span>
        {typeof run.code === 'number' ? t('hooks.failed', { code: run.code }) : t('hooks.stopped')}
      </span>
      {open}
      <Button variant="secondary" size="sm" onClick={() => void startAnyway(sessionId)}>
        {t('hooks.startAnyway')}
      </Button>
    </div>
  )
}
