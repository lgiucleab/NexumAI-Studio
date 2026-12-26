/**
 * Settings → Appearance: the theme (match system, dark or light), the colors, the UI zoom (Orca's)
 * and the chat's text size; then the rest of the chat's text, the terminal's colors, the app's
 * icon, the status bar and the pet. All kept on this device.
 */
import { MinusIcon, PlusIcon, RotateCcwIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useKeyText } from '../../../lib/keyboard/shortcuts'
import { setTheme, useThemePref, type ThemePref } from '../../../lib/theme'
import { OWN } from '../../../lib/themes/five'
import {
  setZoom,
  useZoomLevel,
  zoomPercent,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP
} from '../../../lib/zoom'
import { Switch } from '@/components/ui/switch'
import { setPet, usePet } from '../../pet/settings'
import { BarSettings } from '../../statusbar/BarSettings'
import { FoldRow, MoreOptions, ROWS, SettingRow } from '../rows'
import { AppColors } from './AppColors'
import { AppIconRow } from './AppIconRow'
import { CHAT_LOOK_ROWS, ChatLook, ChatTextSize } from './ChatLook'
import { Pictures } from './Pictures'
import { TerminalColors } from './TerminalColors'

/** The modes' pictures: the app's own panels. */
const MODE_LOOK = {
  system: `linear-gradient(90deg, ${OWN.light.panels} 50%, ${OWN.dark.panels} 50%)`,
  light: OWN.light.panels,
  dark: OWN.dark.panels
}

/** The Appearance page. */
export function AppearanceSection() {
  const { t } = useTranslation()
  // An em dash stands for no keys.
  const zoomIn = useKeyText('zoomIn') ?? '—'
  const zoomOut = useKeyText('zoomOut') ?? '—'
  const theme = useThemePref()
  return (
    <>
      <div className={ROWS}>
        <SettingRow id="theme" title={t('settings.theme')}>
          <Pictures
            label={t('settings.theme')}
            value={theme}
            onChange={(v) => setTheme(v as ThemePref)}
            items={(['system', 'light', 'dark'] as const).map((v) => ({
              id: v,
              name: t(`settings.${v}`),
              look: MODE_LOOK[v]
            }))}
          />
        </SettingRow>
        <AppColors />
        <SettingRow
          id="zoom"
          title={t('settings.uiZoom.title')}
          description={t('settings.uiZoom.description', {
            zoomIn,
            zoomOut
          })}
        >
          <ZoomControl />
        </SettingRow>
        <ChatTextSize />
        <FoldRow
          title={t('settings.chat.look')}
          description={t('settings.chat.lookHint')}
          holds={CHAT_LOOK_ROWS}
        >
          <ChatLook />
        </FoldRow>
        <FoldRow
          title={t('settings.terminal.colorsTitle')}
          description={t('settings.terminal.colorsDescription')}
          holds={['terminalColors']}
        >
          <TerminalColors />
        </FoldRow>
        <FoldRow
          title={t('statusBar.settings.title')}
          description={t('statusBar.settings.description')}
          holds={['statusBar']}
        >
          <div className={ROWS}>
            <BarSettings />
          </div>
        </FoldRow>
      </div>
      <MoreOptions>
        <AppIconRow />
        <SettingRow
          id="pet"
          title={t('settings.pet.title')}
          description={t('settings.pet.description')}
        >
          <PetSwitch />
        </SettingRow>
      </MoreOptions>
    </>
  )
}

/** The pet's on/off switch (off by default). */
function PetSwitch() {
  const { t } = useTranslation()
  const enabled = usePet((s) => s.enabled)
  return (
    <Switch
      aria-label={t('settings.pet.title')}
      checked={enabled}
      onCheckedChange={(on) => setPet({ enabled: on, hidden: false })}
    />
  )
}

/** Orca's zoom control: −, the percentage, + and Reset (off at 100%). */
function ZoomControl() {
  const { t } = useTranslation()
  const level = useZoomLevel()
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('settings.uiZoom.zoomOut')}
        disabled={level <= ZOOM_MIN}
        onClick={() => setZoom(level - ZOOM_STEP)}
      >
        <MinusIcon className="size-3" />
      </Button>
      <span className="w-14 text-center text-sm text-foreground tabular-nums">
        {t('settings.uiZoom.percent', { pct: zoomPercent(level) })}
      </span>
      <Button
        variant="outline"
        size="icon-sm"
        aria-label={t('settings.uiZoom.zoomIn')}
        disabled={level >= ZOOM_MAX}
        onClick={() => setZoom(level + ZOOM_STEP)}
      >
        <PlusIcon className="size-3" />
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="ml-1 gap-1.5"
        disabled={level === 0}
        onClick={() => setZoom(0)}
      >
        <RotateCcwIcon className="size-3" />
        {t('settings.uiZoom.reset')}
      </Button>
    </div>
  )
}
