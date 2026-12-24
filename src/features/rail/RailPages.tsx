/**
 * The rail page the store's screen names (spec 4.5), or nothing on the work and review screens.
 * The larger pages load on first use.
 */
import { lazy } from 'react'
import { Part } from '../../components/Part'
import { useApp } from '../../stores/app'
import { isRailPage, type RailPageId } from './pages'
import { ComparePage } from './ComparePage'
import { useEscToWorkspaces } from './RailPage'
import { PhonePage } from './PhonePage'
import { TeamsPage } from './TeamsPage'
import { ActivityInbox } from '../activity/ActivityInbox'

const LimitsScreen = lazy(() =>
  import('../limits/LimitsScreen').then((m) => ({ default: m.LimitsScreen }))
)
const PluginsScreen = lazy(() =>
  import('../market/PluginsScreen').then((m) => ({ default: m.PluginsScreen }))
)
const AutomationsPage = lazy(() =>
  import('../automations/AutomationsPage').then((m) => ({ default: m.AutomationsPage }))
)
const BotsPage = lazy(() => import('../bots/BotsPage').then((m) => ({ default: m.BotsPage })))
const TasksPage = lazy(() => import('../issues/TasksPage').then((m) => ({ default: m.TasksPage })))

/** Each page's body. */
const PAGE: Record<RailPageId, () => React.ReactNode> = {
  activity: () => <ActivityInbox />,
  tasks: () => <TasksPage />,
  automations: () => <AutomationsPage />,
  compare: () => <ComparePage />,
  teams: () => <TeamsPage />,
  bots: () => <BotsPage />,
  usage: () => <LimitsScreen />,
  plugins: () => <PluginsScreen />,
  skills: () => <PluginsScreen only="skills" />,
  phone: () => <PhonePage />
}

/** The page on screen. */
export function RailPages() {
  const screen = useApp((s) => s.screen)
  if (!isRailPage(screen)) {
    return null
  }
  return <Page screen={screen} />
}

/** One page, with Esc back to the workspaces while it shows. */
function Page({ screen }: { screen: RailPageId }) {
  useEscToWorkspaces()
  return (
    // Keyed so switching between Plugins and Skills starts each fresh.
    <div key={screen} className="flex min-h-0 flex-1 flex-col">
      <Part>{PAGE[screen]()}</Part>
    </div>
  )
}
