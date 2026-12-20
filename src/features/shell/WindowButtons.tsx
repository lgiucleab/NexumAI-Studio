/**
 * The sidebar button and the right-panel button, pinned to the window's top corners so
 * they never move when either side opens or closes (as in Claude's desktop
 * app). The bars under them (sidebar top row, chat header, panel tabs, pane
 * strip) are as tall as the header row and leave room for them. Hidden at phone width.
 */
import { cn } from '../../lib/cn'
import { isMac } from '../../lib/platform'
import { AppMenuButton } from '../appmenu/AppMenuButton'
import { PanelToggle } from '../changes/RightPanel'
import { SidebarToggle } from '../sidebar/SidebarToggle'

/**
 * The fixed buttons (and, off macOS, the app menu's ≡); `work` adds the right panel's (it belongs to the work screen), and
 * `sidebarToggle` is off on rail pages, which hide the sidebar.
 */
export function WindowButtons({
  work,
  sidebarToggle = true
}: {
  work: boolean
  sidebarToggle?: boolean
}) {
  return (
    <>
      {/* On macOS it sits just right of the traffic lights; elsewhere the app menu's ≡ comes first. */}
      {(sidebarToggle || !isMac) && (
        <div
          className={cn(
            'fixed top-0 z-40 flex h-app-header items-center gap-1.5 max-sm:hidden',
            isMac ? 'left-[78px]' : 'left-2'
          )}
        >
          {!isMac && <AppMenuButton />}
          {sidebarToggle && <SidebarToggle />}
        </div>
      )}
      {work && (
        <div className="fixed top-0 right-[calc(var(--wc)+0.5rem)] z-40 flex h-app-header items-center max-sm:hidden">
          <PanelToggle />
        </div>
      )}
    </>
  )
}
