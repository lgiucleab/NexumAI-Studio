/** Settings → SSH: the hosts, and how the app connects to them. */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { setSshReconnect, setSystemSsh, useSshReconnect, useSystemSsh } from '../../../lib/ssh'
import { HostList } from '../../ssh/HostList'
import { ROWS, SettingRow } from '../rows'

/** The SSH section. */
export function SshSection() {
  const { t } = useTranslation()
  const system = useSystemSsh()
  const reconnect = useSshReconnect()
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">{t('settings.ssh.body')}</p>
      <HostList />
      <div className={ROWS}>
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
        <SettingRow
          id="sshReconnect"
          title={t('ssh.reconnect')}
          description={t('ssh.reconnectBody')}
        >
          <Switch
            checked={reconnect}
            onCheckedChange={setSshReconnect}
            aria-label={t('ssh.reconnect')}
          />
        </SettingRow>
      </div>
    </div>
  )
}
