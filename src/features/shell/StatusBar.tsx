/**
 * The 24 px status bar along the window's bottom edge (Orca's
 * `components/status-bar/`, Phase 3 item 3): the usage roster takes the spare
 * width on the left; on the right a strip of segments that scrolls sideways
 * when narrow (the floating terminal, keep-awake, resources, ports, sync, the pet), then the attention pill
 * (updates),
 * which never shrinks. Right-click empty space or the chips to hide items.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState, type MouseEvent } from 'react'
import { Cloud } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useSync } from '../../stores/sync'
import { PetStatusSegment } from '../pet/Pet'
import { FloatingButton } from '../floating/FloatingTerminal'
import { AttentionPill } from '../statusbar/AttentionPill'
import { BarMenu, type MenuPoint } from '../statusbar/BarMenu'
import { KeepAwake } from '../statusbar/KeepAwake'
import { PortsSegment } from '../statusbar/PortsSegment'
import { useBar } from '../statusbar/prefs'
import { useResources } from '../statusbar/resources'
import { ResourcesSegment } from '../statusbar/ResourcesSegment'
import { UsageArea } from '../statusbar/UsageArea'

/** The status bar, or nothing when hidden. */
export function StatusBar() {
  const { t } = useTranslation()
  const visible = useBar((s) => s.visible)
  const items = useBar((s) => s.items)
  const signedIn = useSync((s) => !!s.status?.signedIn)
  const syncing = useSync((s) => s.progress !== null)
  const [point, setPoint] = useState<MenuPoint>(null)
  // The memory warning opens it wherever the bar stands.
  const resources = useResources((s) => s.open)
  if (!visible && !resources) {
    return null
  }
  /** Opens the item menu at the pointer, except over a segment's own controls. */
  const onContextMenu = (e: MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('[data-bar-exempt]')) {
      return
    }
    e.preventDefault()
    const box = e.currentTarget.getBoundingClientRect()
    setPoint({ x: e.clientX - box.left, y: e.clientY - box.top })
  }
  return (
    <footer
      aria-label={t('statusBar.label')}
      data-orca-status-bar
      onContextMenu={onContextMenu}
      className="relative flex h-6 min-h-6 flex-none items-center gap-4 overflow-clip px-3.5 text-xs whitespace-nowrap text-muted-foreground select-none bg-shell-frame [overflow-clip-margin:3px]"
    >
      <UsageArea />
      <div className="-mx-1 flex min-w-0 items-center self-stretch overflow-x-auto scrollbar-none">
        <div className="flex w-max items-center gap-3 px-1">
          <FloatingButton />
          <KeepAwake />
          {(resources || items.includes('resources')) && <ResourcesSegment />}
          {items.includes('ports') && <PortsSegment />}
          {signedIn && items.includes('sync') && (
            <span className="inline-flex items-center gap-1.5">
              <Cloud className="size-3" />
              {syncing ? t('statusBar.syncing') : t('statusBar.synced')}
            </span>
          )}
          <PetStatusSegment />
        </div>
      </div>
      <AttentionPill />
      <BarMenu point={point} onClose={() => setPoint(null)} />
    </footer>
  )
}
