/**
 * Settings → Appearance: the theme (match system, dark or light), the app's icon, the language and the UI zoom
 * (Orca's), all kept on this device.
 */
import { MinusIcon, PlusIcon, RotateCcwIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import {
  LANGUAGES,
  NATIVE_NAMES,
  detectLanguage,
  isMachineTranslated,
  languageChoice,
  setLanguage,
  type LanguageChoice
} from '../../../i18n'
import { track } from '../../../lib/telemetry'
import { useKeyText } from '../../../lib/keyboard/shortcuts'
import { setTheme, useThemePref, type ThemePref } from '../../../lib/theme'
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
import { ROWS, Segmented, SettingRow } from '../rows'
import { AppColors } from './AppColors'
import { AppIconRow } from './AppIconRow'

/** The Appearance section. */
export function AppearanceSection() {
  const { t, i18n } = useTranslation()
  // An em dash stands for no keys.
  const zoomIn = useKeyText('zoomIn') ?? '—'
  const zoomOut = useKeyText('zoomOut') ?? '—'
  const theme = useThemePref()
  // Kept here too: choosing System when it resolves to the shown language changes nothing i18next reports.
  const [choice, setChoice] = useState(languageChoice)
  /** Remembers and applies a language choice. */
  const choose = (v: string) => {
    setChoice(v as LanguageChoice)
    void setLanguage(v as LanguageChoice)
    track({
      event: 'setting_changed',
      properties: { setting: 'language', value: v as LanguageChoice }
    })
  }
  return (
    <div className={ROWS}>
      <SettingRow id="theme" title={t('settings.theme')}>
        <Segmented
          label={t('settings.theme')}
          value={theme}
          onChange={setTheme}
          options={(['system', 'dark', 'light'] as ThemePref[]).map((v) => ({
            value: v,
            label: t(`settings.${v}`)
          }))}
        />
      </SettingRow>
      <AppColors />
      <AppIconRow />
      <SettingRow id="language" title={t('settings.language')}>
        <div className="flex flex-col items-end gap-1.5">
          <Select value={choice} onValueChange={choose}>
            <SelectTrigger size="sm" aria-label={t('settings.language')} className="min-w-[190px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">
                {t('settings.languageSystem')}
                <span className="ml-2 text-muted-foreground">{NATIVE_NAMES[detectLanguage()]}</span>
              </SelectItem>
              {LANGUAGES.map((l) => (
                <SelectItem key={l} value={l}>
                  {NATIVE_NAMES[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isMachineTranslated(i18n.language) && (
            <p className="max-w-[260px] text-right text-[12.5px] text-muted-foreground">
              {t('settings.machineTranslated')}
            </p>
          )}
        </div>
      </SettingRow>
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
      <SettingRow
        id="pet"
        title={t('settings.pet.title')}
        description={t('settings.pet.description')}
      >
        <PetSwitch />
      </SettingRow>
      <BarSettings />
    </div>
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
