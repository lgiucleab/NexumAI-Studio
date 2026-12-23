/**
 * Settings → Terminal (spec 6.3.5): the colors every terminal uses, whether each project keeps its
 * own shell history, whether terminals go on while the app is closed, and the `nexum` command.
 */
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { setOwnHistory, useOwnHistory } from '../../../lib/terminal/history'
import { ROWS, SettingRow } from '../rows'
import { KeepRunning } from './KeepRunning'
import { NexumCommand } from './NexumCommand'
import { TerminalColors } from './TerminalColors'

/** The Terminal section. */
export function TerminalSection() {
  const { t } = useTranslation()
  const { on } = useOwnHistory()
  return (
    <div className={ROWS}>
      <TerminalColors />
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
      <KeepRunning />
      <NexumCommand />
    </div>
  )
}
