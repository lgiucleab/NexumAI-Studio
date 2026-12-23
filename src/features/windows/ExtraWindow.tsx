/**
 * An extra window (Phase 4 §6.8.1): the tabs moved to it and the right panel, without the sidebar,
 * the rail and the status bar, which are the main window's. So is everything that runs in the
 * background.
 */
import { lazy, Suspense, useEffect } from 'react'
import { Toaster } from '../../components/ui/sonner'
import { TooltipProvider } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useSetup } from '../../stores/setup'
import { PanelToggle, RightPanel } from '../changes/RightPanel'
import { useGitRefresh } from '../changes/useGitRefresh'
import { startBuffers } from '../files/closing'
import { UnsavedDialog } from '../files/UnsavedDialog'
import { HookTrustDialog } from '../hooks/HookTrustDialog'
import { PaneGrid } from '../panes/PaneGrid'
import { UpgradeDialog } from '../pro/UpgradeDialog'
import { QuickCommandDialog } from '../quick/QuickCommandDialog'
import { QuickOpen } from '../quickopen/QuickOpen'
import { SendDialog } from '../send/SendDialog'
import { StartupError } from '../shell/StartupError'
import { useReadShown } from '../chat/useReadShown'
import { Links } from '../weblinks/Links'
import { startExtra } from './extra'

const ReviewScreen = lazy(() =>
  import('../review/ReviewScreen').then((m) => ({ default: m.ReviewScreen }))
)

/** The window's content. */
export function ExtraWindow() {
  const ready = useApp((s) => s.ready)
  const review = useApp((s) => s.screen === 'review')
  useGitRefresh()
  useReadShown()
  useEffect(startExtra, [])
  useEffect(startBuffers, [])
  useEffect(() => void (ready === 'ok' && useSetup.getState().loadAgents()), [ready])
  if (ready === 'loading') {
    return null
  }
  if (ready !== 'ok') {
    return <StartupError error={ready} />
  }
  return (
    <TooltipProvider>
      <Links>
        <div className="flex h-full bg-background">
          <main
            data-testid="pane-grid"
            className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
          >
            <div className={cn('flex min-h-0 flex-1 flex-col', review && 'hidden')}>
              <PaneGrid />
            </div>
            {review && (
              <Suspense fallback={null}>
                <ReviewScreen />
              </Suspense>
            )}
          </main>
          {!review && <RightPanel />}
        </div>
        {!review && (
          <div className="fixed top-0 right-[calc(var(--wc)+0.5rem)] z-40 flex h-app-header items-center max-sm:hidden">
            <PanelToggle />
          </div>
        )}
        <QuickCommandDialog />
        <SendDialog />
        <QuickOpen />
        <HookTrustDialog />
        <UnsavedDialog />
        <UpgradeDialog />
        <Toaster />
      </Links>
    </TooltipProvider>
  )
}
