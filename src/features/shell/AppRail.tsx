/**
 * The app rail (spec step 4.1; portions ported from Orca, https://github.com/stablyai/orca,
 * MIT, Copyright (c) 2026 Lovecast Inc., `components/app-rail/`): a 40 px column
 * on the shell frame at the window's left edge, below the header row the
 * traffic lights use. Workspaces at the top, then "More" for the pages that
 * still live in Settings; Settings and the profile menu at the foot. The
 * other pages (Activity, Tasks, Automations, Compare, Teams) join as §4.5 and
 * Phase 4 build them.
 */
import { DropdownMenu as M } from 'radix-ui'
import {
  BlocksIcon,
  EllipsisIcon,
  GaugeIcon,
  LayersIcon,
  SettingsIcon,
  SmartphoneIcon
} from 'lucide-react'
import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { cn } from '../../lib/cn'
import { useApp } from '../../stores/app'
import { useSettings, type SectionId } from '../../stores/settings'
import { ProfileMenu } from '../sidebar/ProfileMenu'

/** Orca's rail icon size and stroke. */
const ICON = { size: 15, strokeWidth: 1.75, 'aria-hidden': true } as const

/** The pages "More" opens, in Settings for now. */
const MORE: { section: SectionId; icon: ReactNode }[] = [
  { section: 'limits', icon: <GaugeIcon {...ICON} /> },
  { section: 'plugins', icon: <BlocksIcon {...ICON} /> },
  { section: 'phone', icon: <SmartphoneIcon {...ICON} /> }
]

/** One 28 px rail button with its tooltip (Orca's AppRailButton). */
function RailButton({
  label,
  active = false,
  children,
  ...props
}: { label: string; active?: boolean; children: ReactNode } & ComponentPropsWithoutRef<'button'>) {
  return (
    // A menu trigger passes its props (and ref) through here onto the button.
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <button
          type="button"
          {...props}
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-muted-foreground',
            // Svg opacity, not an alpha colour: per-stroke alpha brightens where strokes overlap.
            active
              ? 'bg-foreground/10 text-foreground'
              : 'text-muted-foreground hover:bg-foreground/6 data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground [&>svg]:opacity-80 hover:[&>svg]:opacity-100'
          )}
        >
          {children}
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
  const work = useApp((s) => s.screen === 'work')
  const settingsOpen = useSettings((s) => s.open)
  const show = useSettings((s) => s.show)
  /** Shows the work screen, closing Settings if it is over it. */
  const toWorkspaces = () => {
    useSettings.getState().close()
    useApp.getState().setScreen('work')
  }
  return (
    <nav
      aria-label={t('rail.label')}
      className="flex w-10 flex-none flex-col items-center justify-between bg-shell-frame pt-[calc(var(--app-header-height)+0.5rem)] pb-1"
    >
      <div className="flex flex-col items-center gap-3.5">
        <RailButton
          label={t('rail.workspaces')}
          active={work && !settingsOpen}
          onClick={toWorkspaces}
        >
          <LayersIcon {...ICON} />
        </RailButton>
        <M.Root>
          <M.Trigger asChild>
            <RailButton label={t('rail.more')}>
              <EllipsisIcon {...ICON} />
            </RailButton>
          </M.Trigger>
          <M.Portal>
            <M.Content
              side="right"
              align="start"
              sideOffset={6}
              className="z-50 min-w-[200px] rounded-lg border border-floating-border bg-floating-surface p-1 shadow-floating"
            >
              {MORE.map(({ section, icon }) => (
                <M.Item
                  key={section}
                  onSelect={() => show(section)}
                  className="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-highlighted:bg-accent"
                >
                  {icon}
                  {t(`settings.sections.${section}`)}
                </M.Item>
              ))}
            </M.Content>
          </M.Portal>
        </M.Root>
      </div>
      <div className="flex flex-col items-center gap-3.5">
        <RailButton label={t('settings.title')} active={settingsOpen} onClick={() => show()}>
          <SettingsIcon {...ICON} />
        </RailButton>
        <ProfileMenu compact />
      </div>
    </nav>
  )
}
