/**
 * Root component: loads the store once, then shows the window, or the
 * startup error when the backend could not open its database. The pane grid
 * stays mounted behind the other screens so live sessions and terminals keep
 * their state; each screen blurs in as it opens. Settings is a window over
 * all of it. A configured build that is signed out shows
 * only the sign-in screen; nothing shows until the first sync status is read.
 */
import { lazy, useEffect, useState, type ReactNode } from 'react'
import { TooltipProvider } from './components/ui/tooltip'
import { startAgentUpdates } from './features/updates/agentUpdates'
import { PaneGrid } from './features/panes/PaneGrid'
import { RailPages } from './features/rail/RailPages'
import { Shell } from './features/shell/Shell'
import { Part } from './components/Part'
import { StartupError } from './features/shell/StartupError'
import { cn } from './lib/cn'
import { useQueueRunner } from './features/queue/useQueueRunner'
import { watchAddresses } from './features/browser/addresses'
import { watchDownloads } from './features/browser/downloads'
import { watchLogins } from './features/browser/logins/store'
import { useReadShown } from './features/chat/useReadShown'
import { Links } from './features/weblinks/Links'
import { watchPages } from './features/browser/pages'
import { CrashQuestion } from './features/diagnostics/CrashQuestion'
import { InstallDialog } from './features/ssh/InstallDialog'
import { TrustDialog } from './features/ssh/TrustDialog'
import { startQuit } from './features/quit/store'
import { startTray } from './features/tray/store'
import { startWindows } from './features/windows/peers'
import { useApp } from './stores/app'
import { loadAllModels } from './stores/models'
import { sendWhenBack } from './stores/followUps'
import { useHosts } from './stores/hosts'
import { useSync } from './stores/sync'
import { useSetup } from './stores/setup'
import { useSettings } from './stores/settings'
import { SignInScreen } from './features/signin/SignInScreen'
import { TourOverlay } from './features/tours/TourOverlay'
import { decideEligibility } from './features/tours/store'
import { Pet } from './features/pet/Pet'
import { DockBadge } from './features/activity/DockBadge'
import { FloatingTerminal } from './features/floating/FloatingTerminal'
import { QuickCommandDialog } from './features/quick/QuickCommandDialog'
import { SendDialog } from './features/send/SendDialog'
import { JumpPalette } from './features/jump/JumpPalette'
import { QuickOpen } from './features/quickopen/QuickOpen'
import { CleanupDialogs } from './features/cleanup/CleanupDialogs'
import { HookTrustDialog } from './features/hooks/HookTrustDialog'

// Screens opened now and then load the first time they are shown, so a start
// only reads the code for the chats.
const ReviewScreen = lazy(() =>
  import('./features/review/ReviewScreen').then((m) => ({ default: m.ReviewScreen }))
)
const SettingsWindow = lazy(() =>
  import('./features/settings/SettingsWindow').then((m) => ({ default: m.SettingsWindow }))
)

/** What floats over the window; each on its own, so one that crashes leaves the others. */
const OVERLAYS = [
  TourOverlay,
  Pet,
  DockBadge,
  FloatingTerminal,
  QuickCommandDialog,
  SendDialog,
  JumpPalette,
  QuickOpen,
  HookTrustDialog,
  CleanupDialogs,
  TrustDialog,
  CrashQuestion,
  InstallDialog
]

/** Top-level application component. */
export default function App() {
  const ready = useApp((s) => s.ready)
  const load = useApp((s) => s.load)
  const screen = useApp((s) => s.screen)
  // Settings' code loads the first time it opens; it then stays mounted so it can animate closed.
  const settingsOpen = useSettings((s) => s.open)
  const [settingsUsed, setSettingsUsed] = useState(false)
  if (settingsOpen && !settingsUsed) {
    setSettingsUsed(true)
  }
  const checked = useSync((s) => s.checked)
  // Decided locally (no server call), so an offline start still opens the app.
  const signInGate = useSync((s) => !!s.status?.configured && !s.status.signedIn && !s.local)
  useEffect(() => void load(), [load])
  // Dev-server addresses are collected from the start, so the Browser has them when opened.
  useEffect(() => watchAddresses(), [])
  // Browser pages live as long as their tabs, on screen or not.
  useEffect(() => watchPages(), [])
  useEffect(() => watchDownloads(), [])
  useEffect(() => watchLogins(), [])
  // The extra windows: what they show, and what they give back.
  useEffect(startWindows, [])
  useEffect(startQuit, [])
  useEffect(startTray, [])
  useReadShown()
  // Sync events and polling run once the backend is up.
  useEffect(() => (ready === 'ok' ? useSync.getState().init() : undefined), [ready])
  useEffect(() => sendWhenBack(), [])
  // The SSH hosts that were in use when the app closed.
  useEffect(() => void (ready === 'ok' && useHosts.getState().reconnect()), [ready])
  // Which agents are installed: menus offer only those.
  useEffect(() => void (ready === 'ok' && useSetup.getState().loadAgents()), [ready])
  // Which models they offer, so the model menu has the newest ones before it opens.
  useEffect(() => void (ready === 'ok' && loadAllModels(useApp.getState().accounts)), [ready])
  // The agents stay current, so new models arrive by themselves.
  useEffect(() => (ready === 'ok' ? startAgentUpdates() : undefined), [ready])
  // Tours show on their own only to first-run installs, decided once the projects are known.
  useEffect(() => {
    if (ready === 'ok') {
      decideEligibility(useApp.getState().projects.length)
    }
  }, [ready])
  // Queued prompts wait while the app itself isn't shown.
  useQueueRunner(ready === 'ok' && checked && !signInGate)
  if (ready === 'loading') {
    return null
  }
  if (ready !== 'ok') {
    return <StartupError error={ready} />
  }
  // A failed first status read leaves `checked` set and the status null: the app shows.
  if (!checked) {
    return null
  }
  if (signInGate) {
    return <SignInScreen />
  }
  /** A screen, shown at once (no fade: Claude's app switches screens instantly). */
  const fade = (node: ReactNode) => (
    <div key={screen} className="flex min-h-0 flex-1 flex-col">
      <Part>{node}</Part>
    </div>
  )
  return (
    <TooltipProvider>
      <Links>
        <Shell
          main={
            <>
              <div
                data-testid="pane-grid"
                className={cn('flex min-h-0 flex-1 flex-col', screen !== 'work' && 'hidden')}
              >
                <PaneGrid />
              </div>
              {screen === 'review' && fade(<ReviewScreen />)}
              <RailPages />
            </>
          }
        />
        {settingsUsed && (
          <Part quiet>
            <SettingsWindow />
          </Part>
        )}
        {OVERLAYS.map((Overlay, i) => (
          <Part key={i} quiet>
            <Overlay />
          </Part>
        ))}
      </Links>
    </TooltipProvider>
  )
}
