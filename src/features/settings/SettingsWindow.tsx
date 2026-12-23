/**
 * The Settings window: a large dialog over the app with a search box and the
 * section list on the left (grouped, on a darker strip, as in Claude's
 * settings) and the chosen section on the right, shown at once. Typing in the
 * box replaces the list with matching settings from every section (Orca's
 * search); opening one shows its section and tints its row. Esc clears the
 * search first, then closes. At phone width it fills the screen and the list is its own
 * view: picking a section shows it alone, with a back button to the list.
 */
import {
  BellIcon,
  BlocksIcon,
  BotIcon,
  ChevronLeftIcon,
  CodeIcon,
  DownloadIcon,
  FolderIcon,
  InfoIcon,
  PlugIcon,
  RefreshCwIcon,
  GitBranchIcon,
  GaugeIcon,
  GlobeIcon,
  KeyRoundIcon,
  KeyboardIcon,
  MessageSquareIcon,
  ShieldIcon,
  ServerIcon,
  SquareTerminalIcon,
  SunIcon,
  UserIcon,
  UsersIcon,
  type LucideIcon
} from 'lucide-react'
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent
} from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useBreakpoint } from '../../lib/breakpoint'
import { cn } from '../../lib/cn'
import { SECTION_GROUPS, useSettings, type SectionId } from '../../stores/settings'
import { useApp } from '../../stores/app'
import { AboutSection } from './sections/About'
import { AccountsSection } from './sections/Accounts'
import { AgentsSection } from './sections/Agents'
import { AppearanceSection } from './sections/Appearance'
import { ChatSection } from './sections/Chat'
import { CleanupSection } from './sections/Cleanup'
import { EditorSection } from './sections/Editor'
import { IntegrationsSection } from './sections/Integrations'
import { NotificationsSection } from './sections/Notifications'
import { BrowserSection } from './sections/Browser'
import { McpServersSection } from './sections/McpServers'
import { PasswordsSection } from './sections/Passwords'
import { PrivacySection } from './sections/Privacy'
import { ProfileSection } from './sections/Profile'
import { ProjectSection } from './sections/Project'
import { ShortcutsSection } from './sections/Shortcuts'
import { SshSection } from './sections/Ssh'
import { SyncSection } from './sections/Sync'
import { TerminalSection } from './sections/Terminal'
import { UpdatesSection } from './sections/Updates'
import { UsageSection } from './sections/Usage'
import { GettingStartedFooter, GettingStartedSection } from '../onboarding/GettingStarted'
import type { SearchableSection } from './search/entries'
import { settingsResults, type SettingsResult } from './search/results'
import { SearchBox, SearchResults } from './SettingsSearch'
import { useTargetHighlight } from './highlight'
import { ComputerPicker, HostPage, usePickedHost } from './ComputerPicker'

/** Each section's nav icon and body. */
const SECTION: Record<SectionId, { icon: LucideIcon; body: ComponentType }> = {
  profile: { icon: UserIcon, body: ProfileSection },
  accounts: { icon: UsersIcon, body: AccountsSection },
  agents: { icon: BotIcon, body: AgentsSection },
  integrations: { icon: PlugIcon, body: IntegrationsSection },
  mcp: { icon: BlocksIcon, body: McpServersSection },
  appearance: { icon: SunIcon, body: AppearanceSection },
  chat: { icon: MessageSquareIcon, body: ChatSection },
  terminal: { icon: SquareTerminalIcon, body: TerminalSection },
  editor: { icon: CodeIcon, body: EditorSection },
  shortcuts: { icon: KeyboardIcon, body: ShortcutsSection },
  ssh: { icon: ServerIcon, body: SshSection },
  browser: { icon: GlobeIcon, body: BrowserSection },
  passwords: { icon: KeyRoundIcon, body: PasswordsSection },
  cleanup: { icon: GitBranchIcon, body: CleanupSection },
  notifications: { icon: BellIcon, body: NotificationsSection },
  usage: { icon: GaugeIcon, body: UsageSection },
  privacy: { icon: ShieldIcon, body: PrivacySection },
  sync: { icon: RefreshCwIcon, body: SyncSection },
  updates: { icon: DownloadIcon, body: UpdatesSection },
  about: { icon: InfoIcon, body: AboutSection },
  start: { icon: InfoIcon, body: GettingStartedSection },
  project: { icon: FolderIcon, body: ProjectSection }
}

/** The window; renders nothing while closed. */
export function SettingsWindow() {
  const { t } = useTranslation()
  const open = useSettings((s) => s.open)
  const section = useSettings((s) => s.section)
  const show = useSettings((s) => s.show)
  const close = useSettings((s) => s.close)
  const showProject = useSettings((s) => s.showProject)
  const projectId = useSettings((s) => s.projectId)
  const projects = useApp((s) => s.projects)
  const [query, setQuery] = useState('')
  const phone = useBreakpoint() === 'phone'
  // Phone width only: whether a section was picked (shown alone) or the list is showing.
  const [picked, setPicked] = useState(false)
  const listOnly = phone && !picked
  const bodyOnly = phone && picked
  const searching = query.trim() !== ''
  const { shown, hidden } = searching
    ? settingsResults(query, t, SECTION_GROUPS.flat() as SearchableSection[])
    : { shown: [], hidden: 0 }
  const [selected, setSelected] = useState(0)
  // A new query starts again at the best result.
  useEffect(() => setSelected(0), [query])
  const input = useRef<HTMLInputElement>(null)
  const highlight = useTargetHighlight()
  const Body = SECTION[section].body
  const computer = usePickedHost()

  /** Shows a result's section; a row result is scrolled to and tinted. */
  const openResult = (r: SettingsResult) => {
    show(r.section)
    setPicked(true)
    highlight(r.id)
  }
  /** ↑ ↓ through results, Enter opens the selected one. */
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!searching || shown.length === 0) {
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setSelected((i) => (i + step + shown.length) % shown.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      openResult(shown[Math.min(selected, shown.length - 1)])
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent
        aria-describedby={undefined}
        size="flush"
        // "⌘, then type": the box has the cursor when Settings opens.
        onOpenAutoFocus={(e) => {
          if (input.current) {
            e.preventDefault()
            input.current.focus()
          }
        }}
        // The first Esc clears the search; the next one closes.
        onEscapeKeyDown={(e) => {
          // Esc gives up recording a shortcut, not the settings.
          if (document.activeElement?.closest('[data-recording]')) {
            e.preventDefault()
            return
          }
          if (query) {
            e.preventDefault()
            setQuery('')
          }
        }}
        className={cn(
          // The panel on Orca's card colour (--panel), the section list on the main background.
          'settings-panel w-[1040px] max-w-[94vw] bg-panel',
          phone && 'h-full max-h-none w-full max-w-none rounded-none border-0'
        )}
      >
        <header className="flex items-center justify-between border-b border-border pr-12 pl-5">
          <DialogTitle className="mb-0 py-3.5 text-[16px] font-medium">
            {t('settings.title')}
          </DialogTitle>
          {!listOnly && <ComputerPicker />}
        </header>
        <div className={cn('flex h-[min(720px,82vh)]', phone && 'h-[calc(100dvh-52px)]')}>
          {!bodyOnly && (
            <nav
              aria-label={t('settings.title')}
              className={cn(
                'flex w-[220px] flex-none flex-col gap-0.5 overflow-y-auto border-r border-border bg-background p-2.5',
                listOnly && 'w-full border-r-0'
              )}
            >
              <SearchBox
                inputRef={input}
                query={query}
                onQuery={setQuery}
                activeId={searching && shown.length ? `settings-result-${selected}` : undefined}
                onKeyDown={onKeyDown}
              />
              {searching && (
                <SearchResults
                  query={query}
                  results={shown}
                  hidden={hidden}
                  selected={selected}
                  sectionName={(r) => t(`settings.sections.${r.section}`)}
                  icon={(r) => {
                    const Icon = SECTION[r.section].icon
                    return <Icon aria-hidden size={15} />
                  }}
                  onOpen={openResult}
                  onClear={() => {
                    setQuery('')
                    input.current?.focus()
                  }}
                />
              )}
              {!searching &&
                SECTION_GROUPS.map((group, i) => (
                  <div
                    key={group[0]}
                    className={cn(
                      'flex flex-col gap-0.5',
                      i > 0 && 'mt-1 border-t border-border pt-1.5'
                    )}
                  >
                    {group.map((id) => {
                      const Icon = SECTION[id].icon
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-current={id === section ? 'page' : undefined}
                          onClick={() => {
                            show(id)
                            setPicked(true)
                          }}
                          className={cn(
                            'flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[14px] text-foreground hover:bg-default/60',
                            id === section && !listOnly && 'bg-default text-foreground',
                            listOnly && 'py-2.5 text-[15px]'
                          )}
                        >
                          <Icon
                            aria-hidden
                            size={16}
                            className={cn(
                              'flex-none',
                              id === section ? 'text-primary' : 'text-muted-foreground'
                            )}
                          />
                          {t(`settings.sections.${id}`)}
                        </button>
                      )
                    })}
                  </div>
                ))}
              {!searching && projects.length > 0 && (
                <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-1.5">
                  <div className="px-2.5 pt-1 pb-0.5 text-[12px] font-medium text-muted-foreground">
                    {t('settings.projects')}
                  </div>
                  {projects.map((p) => {
                    const current = section === 'project' && p.id === projectId
                    return (
                      <button
                        key={p.id}
                        type="button"
                        aria-current={current ? 'page' : undefined}
                        onClick={() => {
                          showProject(p.id)
                          setPicked(true)
                        }}
                        className={cn(
                          'flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[14px] text-foreground hover:bg-default/60',
                          current && !listOnly && 'bg-default text-foreground',
                          listOnly && 'py-2.5 text-[15px]'
                        )}
                      >
                        <FolderIcon
                          aria-hidden
                          size={16}
                          className={cn(
                            'flex-none',
                            current ? 'text-primary' : 'text-muted-foreground'
                          )}
                        />
                        <span className="truncate">{p.name}</span>
                      </button>
                    )
                  })}
                </div>
              )}
              {/* Orca keeps the checklist's row at the foot of the section list. */}
              <div className="mt-auto border-t border-border pt-1.5">
                <GettingStartedFooter
                  current={section === 'start' && !listOnly}
                  onOpen={() => {
                    show('start')
                    setPicked(true)
                  }}
                />
              </div>
            </nav>
          )}
          {!listOnly && (
            <div className="min-w-0 flex-1 overflow-auto">
              {/* Keyed by section so each opens scrolled to the top; shown at once. */}
              <div
                key={section === 'project' ? `project:${projectId}` : section}
                className={cn('flex max-w-[720px] flex-col gap-2 px-7 py-[22px]', phone && 'p-4')}
              >
                <h2 className="flex items-center gap-1 text-settings-heading font-semibold">
                  {bodyOnly && (
                    <button
                      type="button"
                      aria-label={t('settings.back')}
                      onClick={() => setPicked(false)}
                      className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground"
                    >
                      <ChevronLeftIcon aria-hidden size={15} />
                    </button>
                  )}
                  {section === 'project'
                    ? (projects.find((p) => p.id === projectId)?.name ??
                      t('settings.sections.project'))
                    : t(`settings.sections.${section}`)}
                </h2>
                <Suspense fallback={null}>
                  {computer ? <HostPage key={computer.host.id} row={computer} /> : <Body />}
                </Suspense>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
