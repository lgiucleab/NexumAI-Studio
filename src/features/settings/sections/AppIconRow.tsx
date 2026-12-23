/** Settings → Appearance: the app's icon in the Dock or taskbar, as three pictures to pick from. */
import { useTranslation } from 'react-i18next'
import byDefault from '../../../../src-tauri/icons/128x128@2x.png'
import light from '../../../../src-tauri/icons/app-light.png'
import mono from '../../../../src-tauri/icons/app-mono.png'
import { ToggleGroup, ToggleGroupItem } from '../../../components/ui/toggle-group'
import type { AppIcon } from '../../../lib/api'
import { APP_ICONS, setAppIcon, useAppIcon } from '../../../lib/appIcon'
import { SettingRow } from '../rows'

const PICTURES: Record<AppIcon, string> = { default: byDefault, mono, light }

/** The row. */
export function AppIconRow() {
  const { t } = useTranslation()
  const icon = useAppIcon((s) => s.icon)
  return (
    <SettingRow
      id="appIcon"
      title={t('settings.appIcon.title')}
      description={t('settings.appIcon.description')}
    >
      <ToggleGroup
        type="single"
        spacing={1}
        aria-label={t('settings.appIcon.title')}
        value={icon}
        // An empty value is a second click on the current one.
        onValueChange={(v) => v && void setAppIcon(v as AppIcon)}
      >
        {APP_ICONS.map((id) => (
          <ToggleGroupItem
            key={id}
            value={id}
            className="flex h-auto flex-col gap-1 rounded-lg px-2 py-1.5 text-[12.5px]"
          >
            <img src={PICTURES[id]} alt="" className="size-12" />
            {t(`settings.appIcon.${id}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </SettingRow>
  )
}
