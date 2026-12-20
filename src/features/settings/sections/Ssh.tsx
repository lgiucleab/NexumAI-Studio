/** Settings → SSH: how Nexum connects to remote hosts; for now, the "Use system SSH" switch. */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { setSystemSsh, useSystemSsh } from '../../../lib/ssh'
import { ROWS, SettingRow } from '../rows'

/** The SSH section. */
export function SshSection() {
  const { t } = useTranslation()
  const on = useSystemSsh()
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted-foreground">{t('settings.ssh.body')}</p>
      <div className={ROWS}>
        <SettingRow
          id="systemSsh"
          title={t('settings.ssh.system')}
          description={t('settings.ssh.systemBody')}
        >
          <Switch
            checked={on}
            onCheckedChange={setSystemSsh}
            aria-label={t('settings.ssh.system')}
          />
        </SettingRow>
      </div>
    </div>
  )
}
