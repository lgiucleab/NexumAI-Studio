/**
 * The ☕ segment (Orca's `CaffeinateStatusSegment` and `KeepScreenOnMenuItem`):
 * there unless keep-awake is off, bright while the computer is really kept awake; its menu
 * picks On, Agent or Off and whether the screen stays on too. Settings turns it off and on.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Coffee } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import type { AwakeMode } from '../../lib/api'
import { cn } from '../../lib/utils'
import { setAwake, useAwake } from './awake'

const SEP = '·'
const MODES: AwakeMode[] = ['on', 'agent', 'off']

/** The segment and its menu. */
export function KeepAwake() {
  const { t } = useTranslation()
  const { mode, screen, active } = useAwake()
  // Orca's tooltip: Agent reads Active or Idle; On and Off read as themselves.
  const state =
    mode === 'agent'
      ? active
        ? t('statusBar.awake.active')
        : t('statusBar.awake.idle')
      : t(`statusBar.awake.${mode}`)
  const title = t('statusBar.awake.tooltip', { state })
  const modeName = t(`statusBar.awake.${mode}`)
  if (mode === 'off') {
    return null
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        data-bar-exempt
        aria-label={title}
        title={title}
        className={cn(
          'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded px-1 hover:bg-accent/70 hover:text-foreground',
          active ? 'text-foreground' : 'text-muted-foreground'
        )}
      >
        <Coffee aria-hidden className="size-3" />
        {active ? t('statusBar.awake.keeps') : title}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="w-64" data-bar-exempt>
        <DropdownMenuLabel className="flex justify-between gap-2">
          {t('statusBar.awake.title')}
          <span className="font-normal text-muted-foreground">
            {modeName} {SEP} {active ? t('statusBar.awake.active') : t('statusBar.awake.inactive')}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(v) => void setAwake({ mode: v as AwakeMode })}
        >
          {MODES.map((m) => (
            <DropdownMenuRadioItem key={m} value={m} className="py-1.5">
              <span className="flex flex-col">
                {t(`statusBar.awake.${m}`)}
                <span className="text-[11px] text-muted-foreground">
                  {t(`statusBar.awake.${m}Description`)}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={screen}
          onCheckedChange={(on) => void setAwake({ screen: on })}
          className="py-1.5"
        >
          <span className="flex flex-col">
            {t('statusBar.awake.screen')}
            <span className="text-[11px] text-muted-foreground">
              {t('statusBar.awake.screenDescription')}
            </span>
          </span>
        </DropdownMenuCheckboxItem>
        <p className="px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground">
          {t('statusBar.awake.chatNote')}
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
