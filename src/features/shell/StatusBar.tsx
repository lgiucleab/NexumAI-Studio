/**
 * The 24 px status bar along the window's bottom edge (spec step 4.1, Orca's
 * `components/status-bar/`): on the shell frame, the focused chat's branch,
 * account and five-hour usage on the left, sync state and the app version on
 * the right. Phase 4 adds Orca's other segments.
 */
import { getVersion } from '@tauri-apps/api/app'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { BranchIcon } from '../../components/icons'
import { findSession, focusedContent, panelTarget, targetKey, useApp } from '../../stores/app'
import { useSync } from '../../stores/sync'
import { UsageMeter } from '../panes/UsageMeter'
import { PetStatusSegment } from '../pet/Pet'

/** The status bar. */
export function StatusBar() {
  const { t } = useTranslation()
  const target = useApp(useShallow(panelTarget))
  const branch = useApp((s) => {
    const git = target ? s.git[targetKey(target)] : null
    return git && git !== 'loading' ? git.branch : null
  })
  const session = useApp((s) => {
    const c = focusedContent(s)
    return c?.kind === 'session' ? findSession(s, c.id) : undefined
  })
  const account = useApp((s) => s.accounts.find((a) => a.id === session?.accountId))
  const usage = useApp((s) => (session ? s.usage[session.accountId] : undefined))
  const signedIn = useSync((s) => !!s.status?.signedIn)
  const syncing = useSync((s) => s.progress !== null)
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    getVersion().then(setVersion, () => {})
  }, [])

  return (
    <footer
      aria-label={t('statusBar.label')}
      className="flex h-6 min-h-6 flex-none items-center gap-4 overflow-hidden bg-shell-frame px-3.5 text-xs whitespace-nowrap text-muted-foreground select-none"
    >
      {branch && (
        <span className="flex items-center gap-1 font-mono">
          <BranchIcon width="10" height="10" />
          {branch}
        </span>
      )}
      {account && <span>{account.name}</span>}
      {usage && (
        <span className="flex items-center">
          <UsageMeter usage={usage} />
        </span>
      )}
      <span className="ml-auto flex items-center gap-4">
        {signedIn && <span>{syncing ? t('statusBar.syncing') : t('statusBar.synced')}</span>}
        {version && <span>{t('statusBar.version', { version })}</span>}
        <PetStatusSegment />
      </span>
    </footer>
  )
}
