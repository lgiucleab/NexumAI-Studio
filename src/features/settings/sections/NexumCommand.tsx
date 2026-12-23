/**
 * Settings → Terminal → The nexum command (Phase 4 §6.7.4): puts it in the user's own terminals.
 * The chats and terminals the app opened have it anyway.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as api from '../../../lib/api'
import type { CommandStatus } from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { Button } from '../../../components/ui/button'
import { SettingRow } from '../rows'

/** What it looks like; commands are the same in every language. */
const EXAMPLES = `nexum worktree create --agent codex --name fix-login
nexum chat send fix-login "Run the tests again"
nexum tasks list --source linear --mine
nexum automations run "Weekday repo audit"`

/** The row, with examples under it. */
export function NexumCommand() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<CommandStatus | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api.cliStatus().then(setStatus, toastError)
  }, [])
  /** Installs the command, or takes it away. */
  const set = async (on: boolean) => {
    setBusy(true)
    await api.cliSet(on).then(setStatus, toastError)
    setBusy(false)
  }
  return (
    <div>
      <SettingRow
        id="nexumCommand"
        title={t('settings.terminal.command')}
        description={t('settings.terminal.commandDescription')}
      >
        {status && (
          <Button
            variant={status.installed ? 'ghost' : 'secondary'}
            size="sm"
            disabled={busy}
            onClick={() => void set(!status.installed)}
          >
            {t(
              status.installed
                ? 'settings.terminal.commandRemove'
                : 'settings.terminal.commandInstall'
            )}
          </Button>
        )}
      </SettingRow>
      {status?.installed && !status.onPath && (
        <p role="status" className="pb-2 text-settings-detail text-warning">
          {t('settings.terminal.commandPath', { folder: status.folder })}
        </p>
      )}
      <pre className="mb-3.5 overflow-x-auto rounded-md bg-panel-field px-3 py-2 font-mono text-[12px] text-muted-foreground">
        {EXAMPLES}
      </pre>
    </div>
  )
}
