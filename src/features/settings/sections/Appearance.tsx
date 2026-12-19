/** Settings → Appearance: the theme (match system, dark or light) and the language, kept on this device. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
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
import { setTheme, useThemePref, type ThemePref } from '../../../lib/theme'
import { ROWS, Segmented, SettingRow } from '../rows'

/** The Appearance section. */
export function AppearanceSection() {
  const { t, i18n } = useTranslation()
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
      <SettingRow title={t('settings.theme')}>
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
      <SettingRow title={t('settings.language')}>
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
    </div>
  )
}
