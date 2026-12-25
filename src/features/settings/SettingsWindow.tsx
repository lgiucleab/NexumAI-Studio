/**
 * The Settings window: a large dialog over the app with a search box and the
 * page list on the left (on a darker strip, as in Claude's settings; the box stays while
 * the list scrolls) and the chosen section on the right, shown at once. Typing in the
 * box replaces the list with matching settings from every section (Orca's
 * search); opening one shows its section and tints its row. Esc clears the
 * search first, then closes. At phone width it fills the screen and the list is its own
 * view: picking a section shows it alone, with a back button to the list.
 */
import {
  BellIcon,
  ChevronLeftIcon,
  CodeIcon,
  FolderIcon,
  GlobeIcon,
  InfoIcon,
  KeyboardIcon,
  MessageSquareIcon,
  PlugIcon,
  RefreshCwIcon,
  SettingsIcon,
  SunIcon,
  UsersIcon,
  type LucideIcon
} from 'lucide-react'
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from 'react'
import { Part } from '../../components/Part'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { useBreakpoint } from '../../lib/breakpoint'
import { cn } from '../../lib/cn'
import { PAGES, SECTIONS, useSettings, type SectionId } from '../../stores/settings'
import { useApp } from '../../stores/app'
import { CodePage, ConnectionsPage, GeneralPage, SyncPage } from './pages'
import { AboutSection } from './sections/About'
import { AccountsSection } from './sections/Accounts'
import { AppearanceSection } from './sections/Appearance'
import { BrowserSection } from './sections/Browser'
import { ChatSection } from './sections/Chat'
import { NotificationsSection } from './sections/Notifications'
import { ProjectSection } from './sections/Project'
import { ShortcutsSection } from './sections/Shortcuts'
import { GettingStartedFooter, GettingStartedSection } from '../onboarding/GettingStarted'
import { settingsResults, type SettingsResult } from './search/results'
import { SearchBox, SearchResults } from './SettingsSearch'
import { useTargetHighlight } from './highlight'
import { ComputerPicker, HostPage, usePickedHost } from './ComputerPicker'

/** Each section's nav icon and body. */
const SECTION: Record<SectionId, { icon: LucideIcon; body: ComponentType }> = {
  general: { icon: SettingsIcon, body: GeneralPage },
  appearance: { icon: SunIcon, body: AppearanceSection },
  accounts: { icon: UsersIcon, body: AccountsSection },
  chat: { icon: MessageSquareIcon, body: ChatSection },
  notifications: { icon: BellIcon, body: NotificationsSection },
  connections: { icon: PlugIcon, body: ConnectionsPage },
  browser: { icon: GlobeIcon, body: BrowserSection },
  code: { icon: CodeIcon, body: CodePage },
  shortcuts: { icon: KeyboardIcon, body: ShortcutsSection },
  sync: { icon: RefreshCwIcon, body: SyncPage },
  about: { icon: InfoIcon, body: AboutSection },
  start: { icon: InfoIcon, body: GettingStartedSection },
  project: { icon: FolderIcon, body: ProjectSection }
}

/** One row of the list. */
function NavItem(p: {
  icon: LucideIcon
  name: string
  current: boolean
  /** At phone width the list is its own screen: taller rows, and none looks chosen. */
  phone: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      aria-current={p.current ? 'page' : undefined}
      onClick={p.onOpen}
      className={cn(
        'flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[14px] text-foreground hover:bg-default/60',
        p.current && !p.phone && 'bg-default',
        p.phone && 'py-2.5 text-[15px]'
      )}
    >
      <p.icon
        aria-hidden
        size={16}
        className={cn('flex-none', p.current ? 'text-primary' : 'text-muted-foreground')}
      />
      <span className="truncate">{p.name}</span>
    </button>
  )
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
    ? settingsResults(query, t, SECTIONS)
    : { shown: [], hidden: 0 }
  const [selected, setSelected] = useState(0)
  // A new query starts again at the best result.
  useEffect(() => setSelected(0), [query])
  const input = useRef<HTMLInputElement>(null)
  const highlight = useTargetHighlight()
  const Body = SECTION[section].body
  const computer = usePickedHost()
  const project = section === 'project' ? projects.find((p) => p.id === projectId) : undefined
  const page = PAGES.find((p) => p === section)
  const intro = page && (`settings.intro.${page}` as const)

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
          <DialogTitle className="mb-0 py-3.5 text-[15px] font-medium">
            {t('settings.title')}
          </DialogTitle>
          {!listOnly && <ComputerPicker />}
        </header>
        <div className={cn('flex h-[min(720px,82vh)]', phone && 'h-[calc(100dvh-52px)]')}>
          {!bodyOnly && (
            <nav
              aria-label={t('settings.title')}
              className={cn(
                'flex w-[232px] flex-none flex-col border-r border-border bg-background p-2.5',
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
              <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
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
                  PAGES.map((id) => (
                    <NavItem
                      key={id}
                      icon={SECTION[id].icon}
                      name={t(`settings.sections.${id}`)}
                      current={id === section}
                      phone={listOnly}
                      onOpen={() => {
                        show(id)
                        setPicked(true)
                      }}
                    />
                  ))}
                {!searching && projects.length > 0 && (
                  <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-1.5">
                    <div className="px-2.5 pt-1 pb-0.5 text-[12px] font-medium text-muted-foreground">
                      {t('settings.projects')}
                    </div>
                    {projects.map((p) => (
                      <NavItem
                        key={p.id}
                        icon={FolderIcon}
                        name={p.name}
                        current={section === 'project' && p.id === projectId}
                        phone={listOnly}
                        onOpen={() => {
                          showProject(p.id)
                          setPicked(true)
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
              {/* Orca keeps the checklist's row at the foot of the list; About is with it. */}
              <div className="flex flex-col gap-0.5 border-t border-border pt-1.5">
                <NavItem
                  icon={InfoIcon}
                  name={t('settings.sections.about')}
                  current={section === 'about'}
                  phone={listOnly}
                  onOpen={() => {
                    show('about')
                    setPicked(true)
                  }}
                />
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
            // Keyed by section so each opens scrolled to the top; shown at once.
            <div
              key={section === 'project' ? `project:${projectId}` : section}
              className="min-w-0 flex-1 overflow-auto"
            >
              <div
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
                    ? (project?.name ?? t('settings.sections.project'))
                    : t(`settings.sections.${section}`)}
                </h2>
                {project?.path && (
                  <p
                    className="truncate font-mono text-[12px] text-muted-foreground"
                    title={project.path}
                  >
                    {project.path}
                  </p>
                )}
                {intro && <p className="text-[13px] text-muted-foreground">{t(intro)}</p>}
                <Part key={section}>
                  {computer ? <HostPage key={computer.host.id} row={computer} /> : <Body />}
                </Part>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
