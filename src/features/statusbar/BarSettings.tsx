/**
 * Settings › Appearance › Status bar (Orca's `AppearanceStatusBarToggles`):
 * show the whole bar, and the same per-item switches as its right-click menu.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useTranslation } from 'react-i18next'
import { Switch } from '../../components/ui/switch'
import { SettingRow } from '../settings/rows'
import { ItemIcon, itemLabel, useOfferedItems } from './BarMenu'
import { setBar, toggleItem, useBar } from './prefs'

/** The status bar's rows. */
export function BarSettings() {
  const { t } = useTranslation()
  const { visible, items } = useBar()
  const offered = useOfferedItems()
  return (
    <>
      <SettingRow
        title={t('statusBar.settings.title')}
        description={t('statusBar.settings.description')}
      >
        <Switch
          aria-label={t('statusBar.settings.show')}
          checked={visible}
          onCheckedChange={(on) => setBar({ visible: on })}
        />
      </SettingRow>
      {offered.map((id) => (
        <SettingRow
          key={id}
          className="pl-4"
          title={
            <span className="flex items-center gap-2">
              <ItemIcon id={id} />
              {itemLabel(id, t)}
            </span>
          }
        >
          <Switch
            aria-label={itemLabel(id, t)}
            checked={items.includes(id)}
            onCheckedChange={() => toggleItem(id)}
          />
        </SettingRow>
      ))}
    </>
  )
}
