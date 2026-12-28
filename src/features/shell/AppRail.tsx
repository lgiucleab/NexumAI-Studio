/**
 * The app rail (spec steps 4.1 and 4.5; portions ported from Orca, https://github.com/stablyai/orca,
 * MIT, Copyright (c) 2026 Lovecast Inc., `components/app-rail/`): a 68 px column on the shell
 * frame at the window's left edge, below the header row the traffic lights use, each button with
 * its name under the icon (approved UI audit). Chats, the pinned rail pages, then More for the
 * others and Customize rail (pin or unpin a page); Settings and the profile menu at the foot.
 */
import { DropdownMenu as M } from 'radix-ui'
import {
  BlocksIcon,
  BotIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronRightIcon,
  EllipsisIcon,
  GaugeIcon,
  GitCompareArrowsIcon,
  LayersIcon,
  ListTodoIcon,
  SettingsIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  SparklesIcon,
  UsersRoundIcon
} from 'lucide-react'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useSettings } from '../../stores/settings'
import { openRailPage, RAIL_PAGES, setPinned, usePinnedPages, type RailPageId } from '../rail/pages'
import { ProfileMenu } from '../sidebar/ProfileMenu'
import { useTour } from '../tours/useTour'
import { ActivityRailIcon } from '../activity/ActivityHeader'

/** The rail icons' size and stroke. */
const ICON = { size: 18, strokeWidth: 1.75, 'aria-hidden': true } as const

/** Each page's icon. */
const PAGE_ICON: Record<RailPageId, ReactNode> = {
  activity: <ActivityRailIcon {...ICON} />,
  tasks: <ListTodoIcon {...ICON} />,
  automations: <CalendarClockIcon {...ICON} />,
  compare: <GitCompareArrowsIcon {...ICON} />,
  teams: <UsersRoundIcon {...ICON} />,
  bots: <BotIcon {...ICON} />,
  usage: <GaugeIcon {...ICON} />,
  plugins: <BlocksIcon {...ICON} />,
  skills: <SparklesIcon {...ICON} />,
  phone: <SmartphoneIcon {...ICON} />
}

/** A menu row's classes. */
const ITEM =
  'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-highlighted:bg-accent data-[state=open]:bg-accent'
/** The menus' surface. */
const SURFACE =
  'z-50 min-w-[200px] rounded-lg border border-floating-border bg-floating-surface p-1 shadow-floating'

/** One rail button: its icon and `text` under it, with the whole name in a tooltip. */
function RailButton({
  label,
  text = label,
  active = false,
  children,
  ...props
}: {
  label: string
  text?: string
  active?: boolean
  children: ReactNode
} & ComponentPropsWithoutRef<'button'>) {
  return (
    // A menu trigger passes its props (and ref) through here onto the button.
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <button
          type="button"
          {...props}
          // What is seen comes first: people who speak to the computer say it.
          aria-label={label.includes(text) ? label : `${text}: ${label}`}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex w-16 shrink-0 flex-col items-center gap-0.5 rounded-lg pt-1.5 pb-1 text-[11px] leading-4 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
            // Svg opacity, not an alpha colour: per-stroke alpha brightens where strokes overlap.
            active
              ? 'bg-foreground/10 text-foreground'
              : 'text-muted-foreground hover:bg-foreground/6 data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground [&>svg]:opacity-80 hover:[&>svg]:opacity-100'
          )}
        >
          {children}
          <span className="w-full truncate text-center">{text}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** The rail. */
export function AppRail() {
  const { t } = useTranslation()
  const screen = useApp((s) => s.screen)
  const settingsOpen = useSettings((s) => s.open)
  const show = useSettings((s) => s.show)
  const pinned = usePinnedPages()
  const unpinned = RAIL_PAGES.filter((p) => !pinned.includes(p))
  /** Shows the work screen, closing Settings if it is over it. */
  const toWorkspaces = () => {
    useSettings.getState().close()
    useApp.getState().setScreen('work')
  }
  const current = (page: string) => screen === page && !settingsOpen
  // An open page has its own button, also when it lives under More.
  const shown = RAIL_PAGES.filter((p) => pinned.includes(p) || current(p))
  // First-run installs meet the rail through its tour, once the first questions are answered.
  const started = useApp((s) => s.projects.length > 0)
  useTour('rail', started && screen === 'work' && !settingsOpen)
  return (
    <nav
      aria-label={t('rail.label')}
      className="flex w-17 flex-none flex-col items-center justify-between gap-1 bg-shell-frame pt-[calc(var(--app-header-height)+0.5rem)] pb-1"
    >
      <div className="flex min-h-0 [scrollbar-width:none] flex-col items-center gap-1 overflow-y-auto">
        <RailButton
          label={t('rail.workspaces')}
          data-rail-item="work"
          active={current('work')}
          onClick={toWorkspaces}
        >
          <LayersIcon {...ICON} />
        </RailButton>
        {shown.map((page) => (
          <RailButton
            key={page}
            label={t(`rail.pages.${page}`)}
            text={page === 'usage' || page === 'automations' ? t(`rail.short.${page}`) : undefined}
            data-rail-item={page}
            active={current(page)}
            onClick={() => openRailPage(page)}
          >
            {PAGE_ICON[page]}
          </RailButton>
        ))}
        <M.Root>
          <M.Trigger asChild>
            <RailButton label={t('rail.more')} text={t('rail.short.more')} data-rail-item="more">
              <EllipsisIcon {...ICON} />
            </RailButton>
          </M.Trigger>
          <M.Portal>
            <M.Content side="right" align="start" sideOffset={6} className={SURFACE}>
              {unpinned.map((page) => (
                <M.Item
                  key={page}
                  aria-current={current(page) ? 'page' : undefined}
                  onSelect={() => openRailPage(page)}
                  className={ITEM}
                >
                  {PAGE_ICON[page]}
                  {t(`rail.pages.${page}`)}
                </M.Item>
              ))}
              {unpinned.length > 0 && <M.Separator className="my-1 h-px bg-border" />}
              <M.Sub>
                <M.SubTrigger className={ITEM}>
                  <SlidersHorizontalIcon {...ICON} />
                  {t('rail.customize')}
                  <ChevronRightIcon
                    aria-hidden
                    className="ml-auto size-3.5 text-muted-foreground"
                  />
                </M.SubTrigger>
                <M.Portal>
                  <M.SubContent sideOffset={6} className={SURFACE}>
                    {RAIL_PAGES.map((page) => {
                      const on = pinned.includes(page)
                      return (
                        // Orca: one checkbox row per page; toggling keeps the menu open.
                        <M.Item
                          key={page}
                          role="menuitemcheckbox"
                          aria-checked={on}
                          onSelect={(e) => {
                            e.preventDefault()
                            setPinned(page, !on)
                          }}
                          className={ITEM}
                        >
                          {PAGE_ICON[page]}
                          <span className="min-w-0 flex-1 truncate">{t(`rail.pages.${page}`)}</span>
                          <CheckIcon
                            aria-hidden
                            className={cn('size-3.5 text-muted-foreground', !on && 'invisible')}
                          />
                        </M.Item>
                      )
                    })}
                  </M.SubContent>
                </M.Portal>
              </M.Sub>
            </M.Content>
          </M.Portal>
        </M.Root>
      </div>
      <div className="flex flex-col items-center gap-1.5">
        <RailButton label={t('settings.title')} active={settingsOpen} onClick={() => show()}>
          <SettingsIcon {...ICON} />
        </RailButton>
        <ProfileMenu compact />
      </div>
    </nav>
  )
}
