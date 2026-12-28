/**
 * Above the composer of a chat whose agent stopped mid-turn (Phase 4 §6.2.11): Restart goes on
 * with the same agent, folder and account.
 * Behaviour ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { RotateCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import type { Session } from '../../lib/api'
import { hostOfTarget, useApp } from '../../stores/app'
import { useAway } from '../../stores/hosts'
import { useLimits } from '../../stores/limits'
import { restart, useCrashed } from '../../stores/restart'

/** The bar; nothing while the agent works, ended normally or waits for a limit. */
export function RestartBar({ session }: { session: Session }) {
  const { t } = useTranslation()
  const crashed = useCrashed((s) => s[session.id])
  const waiting = useLimits((s) => !!s.waits[session.id] || !!s.switching[session.id])
  const away = useAway(useApp((s) => hostOfTarget(s, { sessionId: session.id })))
  if (away || waiting || session.status === 'running' || (!crashed && session.status !== 'error')) {
    return null
  }
  const client = t(`clients.${session.client}`)
  return (
    <div
      role="status"
      className="mx-auto mb-2 flex w-[calc(100%-36px)] max-w-(--chat-content-max-width) flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-1.5 text-[13px]"
    >
      <span className="min-w-0 flex-1 basis-60">
        {t(crashed ? 'restart.terminal' : 'restart.stopped', { client })}
      </span>
      <Button size="xs" variant="outline" onClick={() => void restart(session.id)}>
        <RotateCw aria-hidden />
        {t('restart.button')}
      </Button>
    </div>
  )
}
