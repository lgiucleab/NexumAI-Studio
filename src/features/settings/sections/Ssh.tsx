/** Settings → Connections: the hosts, and how the app connects to them. */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { setSshReconnect, setSystemSsh, useSshReconnect, useSystemSsh } from '../../../lib/ssh'
import { SettingRow } from '../rows'

/** How the app connects to other computers. */
export function SshOptions() {
  const { t } = useTranslation()
  const system = useSystemSsh()
  const reconnect = useSshReconnect()
  return (
    <>
      <SettingRow
        id="systemSsh"
        title={t('settings.ssh.system')}
        description={t('settings.ssh.systemBody')}
      >
        <Switch
          checked={system}
          onCheckedChange={setSystemSsh}
          aria-label={t('settings.ssh.system')}
        />
      </SettingRow>
      <SettingRow id="sshReconnect" title={t('ssh.reconnect')} description={t('ssh.reconnectBody')}>
        <Switch
          checked={reconnect}
          onCheckedChange={setSshReconnect}
          aria-label={t('ssh.reconnect')}
        />
      </SettingRow>
    </>
  )
}
