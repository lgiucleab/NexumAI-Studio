/**
 * What a chat on an SSH host shows while that host is not connected (Phase 4 §6.8.6): that it is
 * being reached again, or a button to connect. Its agent goes on there meanwhile.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import type { GitTarget } from '../../lib/api'
import { hostOfTarget, useApp } from '../../stores/app'
import { isOn, useAway, useHosts } from '../../stores/hosts'

/** The bar; nothing for this computer (null) and for a connected host. */
export function AwayBar({ host, running = false }: { host: string | null; running?: boolean }) {
  const { t } = useTranslation()
  const away = useAway(host)
  if (!away) {
    return null
  }
  const { id, name } = away.host
  const trying = away.state === 'lost' || away.state === 'connecting'
  return (
    <div
      role="status"
      className="mx-[18px] my-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-caution/40 bg-caution/5 px-3 py-1.5 text-[13px]"
    >
      <span className="text-caution">{t(trying ? 'ssh.away.lost' : 'ssh.away.off', { name })}</span>
      {running && <span className="text-muted-foreground">{t('ssh.away.works')}</span>}
      <Button
        size="xs"
        variant="outline"
        className="ml-auto"
        disabled={away.state === 'connecting'}
        onClick={() => void useHosts.getState().connect(id)}
      >
        {t(trying ? 'ssh.away.tryNow' : 'ssh.connect')}
      </Button>
    </div>
  )
}

/** Below the messages of an agent that works out of sight. */
export function MissedNote({ host }: { host: string | null }) {
  const { t } = useTranslation()
  return useAway(host) ? (
    <p className="mx-auto w-[calc(100%-36px)] max-w-(--chat-content-max-width) pb-2 text-[13px] text-faint">
      {t('ssh.away.missed')}
    </p>
  ) : null
}

/**
 * Shows what reads a target's files once its host was connected: before that there is nothing to
 * read. It stays while the host is away again, and is read anew when that is over.
 */
export function OnceConnected({ target, children }: { target: GitTarget; children: ReactNode }) {
  const host = useApp((s) => hostOfTarget(s, target))
  const on = useHosts((s) => !host || isOn(s.list?.find((h) => h.host.id === host)))
  const [seen, setSeen] = useState(on)
  if (on && !seen) {
    setSeen(true)
  }
  useEffect(() => {
    if (on && host) {
      void useApp.getState().refreshGit(target)
    }
  }, [on, host]) // oxlint-disable-line react-hooks/exhaustive-deps
  return seen ? children : <AwayBar host={host} />
}
