/** Warns when disk or memory runs short: once, and again only after there was room again. */
import { toast } from 'sonner'
import i18n from '../../i18n'
import { resourcesRoom, type Room } from '../../lib/api'
import { fileSize } from '../../lib/format'
import { panelTarget, useApp } from '../../stores/app'
import { useCleanup } from '../../stores/cleanup'
import { useResources } from './resources'

/** How often it looks. */
const EVERY = 60_000
/** Under `low` it warns; from `fine` on there is room again, so a value at the edge warns once. */
const DISK = { low: 2e9, fine: 3e9 }
const MEMORY = { low: 5, fine: 10 }

/** What was warned about and hasn't got better. */
const warned = { disk: false, memory: false }

/** Whether to warn about `what` now that `left` is left. */
function isNews(what: keyof typeof warned, left: number | null, at: typeof DISK): boolean {
  if (left === null || (left >= at.low && left < at.fine)) {
    return false
  }
  const before = warned[what]
  warned[what] = left < at.low
  if (before && !warned[what]) {
    toast.dismiss(`room.${what}`)
  }
  return warned[what] && !before
}

/** Shows the warnings a reading calls for. */
export function warnRoom({ disk, memory }: Room): void {
  if (isNews('disk', disk, DISK)) {
    toast.warning(i18n.t('room.disk', { left: fileSize(disk!) }), {
      id: 'room.disk',
      description: i18n.t('room.diskHint'),
      duration: Infinity,
      closeButton: true,
      action: { label: i18n.t('room.cleanUp'), onClick: () => useCleanup.getState().open(null) }
    })
  }
  if (isNews('memory', memory, MEMORY)) {
    toast.warning(i18n.t('room.memory'), {
      id: 'room.memory',
      description: i18n.t('room.memoryHint'),
      duration: Infinity,
      closeButton: true,
      action: {
        label: i18n.t('room.see'),
        onClick: () => useResources.setState({ open: true })
      }
    })
  }
}

/** Looks now and then; returns the stop. */
export function startRoom(): () => void {
  const look = () =>
    void resourcesRoom(panelTarget(useApp.getState())).then(warnRoom, () => undefined)
  look()
  const timer = setInterval(look, EVERY)
  return () => clearInterval(timer)
}
