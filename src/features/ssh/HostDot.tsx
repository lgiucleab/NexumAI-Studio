/** How an SSH host stands: a dot in its state's color, and a chip with its name for a chat's row. */
import { useTranslation } from 'react-i18next'
import type { HostRow } from '../../lib/api'
import { cn } from '../../lib/cn'
import { useHosts } from '../../stores/hosts'

/** The color of each state. */
const DOTS: Record<HostRow['state'], string> = {
  off: 'bg-faint',
  connecting: 'bg-warning',
  on: 'bg-green',
  lost: 'bg-red'
}

/** The dot; what it means is said beside it. */
export function HostDot({ state }: { state: HostRow['state'] }) {
  return <span aria-hidden className={cn('size-2 flex-none rounded-full', DOTS[state])} />
}

/** The host a chat works on. */
export function HostChip({ id }: { id: string }) {
  const { t } = useTranslation()
  const row = useHosts((s) => s.list?.find((h) => h.host.id === id))
  if (!row) {
    return null
  }
  return (
    <span
      title={t(`ssh.state.${row.state}`)}
      className="flex max-w-28 min-w-0 flex-none items-center gap-1 rounded-full border border-input px-1.5 text-[11.5px] text-muted-foreground"
    >
      <HostDot state={row.state} />
      <span className="truncate">{row.host.name}</span>
    </span>
  )
}
