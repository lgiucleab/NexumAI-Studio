/**
 * The main window, laid out as Orca's shell (spec 4.1): the sidebar, the right
 * panel and the status bar sit on one frame colour, and the main area (with
 * the notices above whatever `main` shows) floats on it as a rounded card. The
 * right panel is hidden on the review screen, which has its own diff. There is no title strip: the sidebar's top row drags the
 * window and leaves room for the macOS traffic lights. At phone width the
 * sidebar moves into a drawer opened from a small strip with a menu button.
 * The sync and device-approval dialogs live here, outside the drawer, so
 * they open at every width.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogSheetContent, DialogTitle } from '../../components/ui/dialog'
import { Part } from '../../components/Part'
import { useBreakpoint } from '../../lib/breakpoint'
import { RightPanel } from '../changes/RightPanel'
import { useGitRefresh } from '../changes/useGitRefresh'
import { focusedContent, useApp } from '../../stores/app'
import { usePartKeys } from './parts'
import { useSidebarShortcut } from '../sidebar/SidebarToggle'
import { useSettings } from '../../stores/settings'
import { useSidebar } from '../../stores/sidebar'
import { Sidebar } from '../sidebar/Sidebar'
import { ApproveDevice } from '../sync/ApproveDevice'
import { SyncDialog } from '../sync/SyncSettings'
import { Toaster } from '../../components/ui/sonner'
import { AppRail } from './AppRail'
import { isRailPage } from '../rail/pages'
import { StatusBar } from './StatusBar'
import { startAwake } from '../statusbar/awake'
import { startPorts } from '../statusbar/portScan'
import { startResources } from '../statusbar/resources'
import { startRoom } from '../statusbar/room'
import { startPrivacy } from '../../lib/privacy'
import { startLive } from '../statusbar/live'
import { startAppMenu } from '../appmenu/native'
import { startBots } from '../bots/says'
import { startBuffers } from '../files/closing'
import { UnsavedDialog } from '../files/UnsavedDialog'
import { usePrRefresh } from '../scm/prs'
import { useLinkOpening } from '../chat/appLink'
import { Titlebar } from './Titlebar'
import { WindowButtons } from './WindowButtons'
import { QuitDialog } from '../quit/QuitDialog'
import { UpdateBanner } from '../updates/UpdateBanner'
import { useUpdates } from '../updates/store'

/** The window layout around `main`. */
export function Shell({ main }: { main: ReactNode }) {
  const { t } = useTranslation()
  useGitRefresh()
  usePrRefresh()
  useLinkOpening()
  // Update by itself shortly after launch, once startup work has settled; a window
  // left open for days looks again every 6 hours and offers the banner.
  // The keep-awake choice reaches the backend even with the status bar hidden.
  useEffect(startAwake, [])
  useEffect(startPorts, [])
  useEffect(startResources, [])
  useEffect(startRoom, [])
  useEffect(startPrivacy, [])
  useEffect(startLive, [])
  useEffect(startAppMenu, [])
  useEffect(startBots, [])
  useEffect(startBuffers, [])
  useEffect(() => {
    const id = setTimeout(() => void useUpdates.getState().autoUpdate(), 10_000)
    const again = setInterval(() => void useUpdates.getState().lookAgain(), 6 * 60 * 60 * 1000)
    return () => {
      clearTimeout(id)
      clearInterval(again)
    }
  }, [])
  const phone = useBreakpoint() === 'phone'
  const [drawer, setDrawer] = useState(false)
  useSidebarShortcut()
  usePartKeys()
  // Leaving phone width closes the drawer, so it does not reopen when the window narrows again.
  if (!phone && drawer) {
    setDrawer(false)
  }
  // Picking something in the drawer (a session, a screen, Settings) closes it to show the result.
  useEffect(() => {
    const close = () => setDrawer(false)
    const offApp = useApp.subscribe((s, p) => {
      if (focusedContent(s) !== focusedContent(p) || s.screen !== p.screen) {
        close()
      }
    })
    // Settings is a window over everything, so it closes the drawer when it opens.
    const offSettings = useSettings.subscribe((s, p) => {
      if (s.open !== p.open) {
        close()
      }
    })
    return () => {
      offApp()
      offSettings()
    }
  }, [])
  const work = useApp((s) => s.screen === 'work')
  const rightOpen = useApp((s) => s.rightPanel && s.activeProject !== null) && work && !phone
  // A rail page fills the card and hides the workspace list (Orca); leaving it restores the list as it was.
  const railPage = useApp((s) => isRailPage(s.screen))
  const sidebarShown = !useSidebar((s) => s.collapsed) && !phone && !railPage
  return (
    <div className="flex h-full flex-col">
      {phone && <Titlebar onMenu={() => setDrawer(true)} />}
      {!phone && <WindowButtons work={work} sidebarToggle={!railPage} />}
      <div data-shell-card className="flex min-h-0 flex-1 flex-col bg-shell-frame">
        <div className={cn('flex min-h-0 flex-1', !rightOpen && 'pr-(--shell-card-inset)')}>
          {!phone && <AppRail />}
          {phone ? (
            <Dialog open={drawer} onOpenChange={setDrawer}>
              <DialogSheetContent aria-describedby={undefined}>
                <DialogTitle className="sr-only">{t('shell.navigation')}</DialogTitle>
                <Part>
                  <Sidebar />
                </Part>
              </DialogSheetContent>
            </Dialog>
          ) : (
            !railPage && (
              <Part>
                <Sidebar />
              </Part>
            )
          )}
          {/* The card: flush at the top, joined to the open right panel's seam, inset from
            the frame's left edge when no sidebar shows (Orca's [data-shell-card] rules). */}
          <main
            data-workspace-shell-content
            data-part
            tabIndex={-1}
            className={cn(
              'relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-b-(--shell-card-radius) border border-t-0 border-border bg-background',
              rightOpen && 'rounded-br-none border-r-0',
              !sidebarShown && 'ml-(--shell-card-inset)',
              phone && 'm-0 rounded-none border-0'
            )}
          >
            {/* Notices float below the header row: in flow they would push
              each screen's header down while the window buttons stay pinned. */}
            <div
              data-notices
              className="pointer-events-none absolute inset-x-0 top-[calc(var(--app-header-height)+6px)] z-30 flex flex-col items-center gap-2 px-4 [&>*]:pointer-events-auto"
            >
              <UpdateBanner />
            </div>
            {main}
          </main>
          {/* Beside the main area it would leave ~75px at phone width. */}
          {work && !phone && (
            <Part>
              <RightPanel />
            </Part>
          )}
        </div>
        {!phone && (
          <Part quiet>
            <StatusBar />
          </Part>
        )}
      </div>
      <SyncDialog />
      <UnsavedDialog />
      <QuitDialog />
      <ApproveDevice />
      <Toaster />
    </div>
  )
}
