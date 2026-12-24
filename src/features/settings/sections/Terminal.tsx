/** Settings → Code and terminal: whether each project keeps its own shell history. */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { setOwnHistory, useOwnHistory } from '../../../lib/terminal/history'
import { SettingRow } from '../rows'

/** The row. */
export function ShellHistory() {
  const { t } = useTranslation()
  const { on } = useOwnHistory()
  return (
    <SettingRow
      id="shellHistory"
      title={t('settings.terminal.history')}
      description={t('settings.terminal.historyDescription')}
    >
      <Switch
        aria-label={t('settings.terminal.history')}
        checked={on}
        onCheckedChange={setOwnHistory}
      />
    </SettingRow>
  )
}
