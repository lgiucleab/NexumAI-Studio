/** The switches of Settings › General and the Phone page for running with no window. */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { SettingRow } from '../settings/rows'
import { setKeep, setLogin, useTray } from './store'

/** "Keep running when I close the window"; `hint` is what the page says about it. */
export function KeepInTray({ hint }: { hint: string }) {
  const { t } = useTranslation()
  const keep = useTray((s) => s.keep)
  return (
    <SettingRow id="keepInTray" title={t('tray.keep')} description={hint}>
      <Switch aria-label={t('tray.keep')} checked={keep} onCheckedChange={setKeep} />
    </SettingRow>
  )
}

/** "Open when I sign in to the computer". */
export function OpenAtSignIn() {
  const { t } = useTranslation()
  const login = useTray((s) => s.login)
  return (
    <SettingRow id="openAtSignIn" title={t('tray.login')} description={t('tray.loginHint')}>
      <Switch
        aria-label={t('tray.login')}
        checked={login}
        onCheckedChange={(on) => void setLogin(on)}
      />
    </SettingRow>
  )
}
