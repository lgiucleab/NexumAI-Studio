/**
 * The pages of Settings that put several parts together: General, Connections, Code and terminal,
 * and Sync and privacy. Each has its common settings first and the rest under "More options".
 */
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../../stores/settings'
import { HostList } from '../ssh/HostList'
import { FoldRow, MoreOptions, ROWS } from './rows'
import { CleanupSection } from './sections/Cleanup'
import { EditorSwitch, FormatRow, OpenFilesIn } from './sections/Editor'
import { IntegrationsSection } from './sections/Integrations'
import { KeepRunning } from './sections/KeepRunning'
import { LanguageRow } from './sections/Language'
import { McpServersSection } from './sections/McpServers'
import { NexumCommand } from './sections/NexumCommand'
import { PrivacySection } from './sections/Privacy'
import { NameRow, PhotoRow } from './sections/Profile'
import { SshOptions } from './sections/Ssh'
import { SyncSection } from './sections/Sync'
import { KeepInTray, OpenAtSignIn } from '../tray/TraySwitches'
import { ShellHistory } from './sections/Terminal'
import { UpdateAgents, UpdateMode, UpdateWait } from './sections/Updates'

/** The user's name, the language, and what the app does by itself. */
export function GeneralPage() {
  const { t } = useTranslation()
  const loadProfile = useSettings((s) => s.loadProfile)
  useEffect(() => void loadProfile(), [loadProfile])
  return (
    <>
      <div className={ROWS}>
        <NameRow field="name" />
        <LanguageRow />
        <KeepRunning />
        <KeepInTray hint={t('tray.keepHint')} />
        <OpenAtSignIn />
        <UpdateMode />
        <UpdateAgents />
      </div>
      <MoreOptions>
        <PhotoRow />
        <NameRow field="alias" />
        <UpdateWait />
        <NexumCommand />
      </MoreOptions>
    </>
  )
}

/** The services, tools and computers agents can use. */
export function ConnectionsPage() {
  return (
    <>
      <IntegrationsSection />
      <McpServersSection />
      <HostList />
      <MoreOptions>
        <SshOptions />
      </MoreOptions>
    </>
  )
}

/** Files, terminals, and the old worktrees. */
export function CodePage() {
  const { t } = useTranslation()
  return (
    <>
      <div className={ROWS}>
        <OpenFilesIn />
        <EditorSwitch id="autosave" />
        <EditorSwitch id="wordWrap" />
        <FormatRow />
        <FoldRow
          title={t('cleanup.settings')}
          description={t('cleanup.settingsHint')}
          holds={['cleanup-merged', 'cleanup-unchanged', 'cleanup-inactive', 'cleanup-ignored']}
        >
          <CleanupSection />
        </FoldRow>
      </div>
      <MoreOptions>
        <EditorSwitch id="vim" />
        <EditorSwitch id="blame" />
        <ShellHistory />
      </MoreOptions>
    </>
  )
}

/** The other devices, and what the app shares. */
export function SyncPage() {
  return (
    <>
      <SyncSection />
      <PrivacySection />
    </>
  )
}
