/**
 * Settings → Appearance → Colors (Phase 4 §6.7.4): the theme the dark and the light interface use,
 * and adding one from a git repository or a folder. A theme plugin only brings colors.
 */
import { RadioGroup } from 'radix-ui'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useTheme, xtermTheme } from '../../../lib/theme'
import { pickAppTheme, removeAppTheme, useAppThemes } from '../../../lib/themes/store'
import { SettingRow } from '../rows'
import { AddTheme } from './AddTheme'
import { ThemeRow } from './ThemeRow'

/** The Colors setting. */
export function AppColors() {
  const { t } = useTranslation()
  // The list is for the interface shown: Theme, above, switches it.
  const when = useTheme()
  const [adding, setAdding] = useState(false)
  const { themes, ...used } = useAppThemes()
  return (
    <div className="pb-3.5">
      <SettingRow
        id="appColors"
        title={t('settings.themes.title')}
        description={t('settings.themes.description')}
      >
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          {t('settings.themes.add')}
        </Button>
      </SettingRow>
      <RadioGroup.Root
        aria-label={t('settings.themes.title')}
        value={used[when]}
        onValueChange={(id) => pickAppTheme(when, id)}
        className="flex flex-col gap-0.5"
      >
        <ThemeRow
          id=""
          name={t('app.title')}
          source={t('settings.terminal.default')}
          colors={xtermTheme(when)}
          used={used[when] === ''}
        />
        {themes
          .filter((theme) => theme.mode === when)
          .map((theme) => (
            <ThemeRow
              key={theme.id}
              id={theme.id}
              name={theme.name}
              source={theme.source}
              colors={theme.terminal}
              used={used[when] === theme.id}
              onRemove={() => removeAppTheme(theme.id)}
            />
          ))}
      </RadioGroup.Root>
      {adding && <AddTheme onClose={() => setAdding(false)} />}
    </div>
  )
}
