/** The room the window's top bar leaves for the fixed buttons (WindowButtons). */
import { cn } from '../../lib/cn'
import { isMain } from '../../lib/windowLabel'
import { isMac } from '../../lib/platform'
import { useApp } from '../../stores/app'
import { useSidebar } from '../../stores/sidebar'

/** The padding classes of a bar at the window's top. */
export function useTopRoom(): string {
  const collapsed = useSidebar((s) => s.collapsed)
  const panelHidden = useApp((s) => !s.rightPanel)
  return cn(
    // An extra window has only the system's buttons there, and only on macOS.
    !isMain && isMac && 'pl-[84px]',
    isMain && collapsed && (isMac ? 'pl-[120px]' : 'pl-[48px]'),
    panelHidden && 'pr-[calc(var(--wc)+3rem)]'
  )
}
