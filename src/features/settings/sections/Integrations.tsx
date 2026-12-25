/**
 * Settings → Connections (Phase 4 §6.7.2): the services the Tasks page reads. GitHub and
 * GitLab go through the user's own gh and glab, which sign in themselves in a terminal; Linear
 * and Jira need a key, kept in the system's secret store. The key is only ever sent from here,
 * never read back.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  integrationConnect,
  integrationDisconnect,
  integrationsStatus,
  openLink,
  type ApiError,
  type Integration,
  type IssueSource
} from '../../../lib/api'
import { errorText, toastError } from '../../../lib/toast'
import { useApp } from '../../../stores/app'
import { useReply } from '../../issues/useReply'
import { runInTerminal, ISSUE_SOURCES } from '../../issues/work'
import { AskDialog, type Ask } from '../AskDialog'
import { OptionsMenu, ROWS, SettingRow } from '../rows'

/** The services with a CLI: how it signs in, and where to get it. */
const CLI = {
  github: { login: 'gh auth login', site: 'https://cli.github.com' },
  gitlab: { login: 'glab auth login', site: 'https://gitlab.com/gitlab-org/cli#installation' }
}
/** The services with a key: where the user makes one. */
const KEYS = {
  linear: 'https://linear.app/settings/account/security',
  jira: 'https://id.atlassian.com/manage-profile/security/api-tokens'
}
type Keyed = keyof typeof KEYS

/** The Integrations section. */
export function IntegrationsSection() {
  const { t } = useTranslation()
  const { data, error, reload } = useReply('status', integrationsStatus)
  const [connecting, setConnecting] = useState<Keyed | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  /** Asks before forgetting a key: the service shows it only once. */
  const disconnect = (source: IssueSource) =>
    setAsk({
      title: t('settings.integrations.disconnectTitle', { source: t(`issues.sources.${source}`) }),
      body: t('settings.integrations.disconnectBody'),
      yes: t('settings.integrations.disconnect'),
      run: () => integrationDisconnect(source).then(reload, (e: ApiError) => toastError(e))
    })
  return (
    <>
      {error && <p className="text-[13px] text-red">{errorText(error)}</p>}
      <div className={ROWS}>
        {ISSUE_SOURCES.map((source) => {
          const now = data?.find((x) => x.source === source)
          return (
            <SettingRow
              key={source}
              id={source}
              title={t(`issues.sources.${source}`)}
              description={now ? <Stands now={now} /> : t('settings.integrations.work')}
            >
              {now ? (
                <Action
                  now={now}
                  onConnect={setConnecting}
                  onDisconnect={disconnect}
                  onRetry={reload}
                />
              ) : (
                !error && (
                  <span className="text-[13px] text-faint">
                    {t('settings.integrations.checking')}
                  </span>
                )
              )}
            </SettingRow>
          )
        })}
      </div>
      {connecting && (
        <ConnectDialog
          source={connecting}
          onClose={() => setConnecting(null)}
          onConnected={() => {
            setConnecting(null)
            reload()
          }}
        />
      )}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </>
  )
}

/** How a service stands, in words. */
function Stands({ now: { source, state, who } }: { now: Integration }) {
  const { t } = useTranslation()
  const name = t(`issues.sources.${source}`)
  if (state !== 'connected') {
    return state === 'missing' && source in CLI
      ? t('settings.integrations.needsApp', { name })
      : t('settings.integrations.work')
  }
  return (
    <>
      <span className="text-green">
        {source in CLI
          ? t('settings.integrations.viaApp', { name })
          : t('settings.integrations.connected')}
      </span>
      {who && <span className="block">{t('settings.integrations.signedInAs', { who })}</span>}
    </>
  )
}

/** A service's next step, or what else can be done with it once connected. */
function Action({
  now: { source, state },
  onConnect,
  onDisconnect,
  onRetry
}: {
  now: Integration
  onConnect: (source: Keyed) => void
  onDisconnect: (source: IssueSource) => void
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const projectId = useApp((s) => s.activeProject ?? s.projects[0]?.id)
  const cli = source === 'github' || source === 'gitlab' ? CLI[source] : null
  const key = source === 'linear' || source === 'jira' ? source : null
  if (state === 'unknown') {
    return (
      <>
        <span className="text-[13px] text-faint">{t('settings.integrations.unknown')}</span>
        <Button size="sm" variant="outline" onClick={onRetry}>
          {t('issues.retry')}
        </Button>
      </>
    )
  }
  /** The CLI's own sign-in, in a terminal of a project. */
  const signIn = () => cli && projectId && void runInTerminal(projectId, cli.login)
  if (state === 'connected') {
    return (
      <OptionsMenu label={t('accounts.menu', { name: t(`issues.sources.${source}`) })}>
        {key ? (
          <>
            <DropdownMenuItem onSelect={() => onConnect(key)}>
              {t('settings.integrations.newKey')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => onDisconnect(key)}>
              {t('settings.integrations.disconnect')}
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem disabled={!projectId} onSelect={signIn}>
            {t('settings.integrations.again')}
          </DropdownMenuItem>
        )}
      </OptionsMenu>
    )
  }
  if (cli && state === 'missing') {
    return (
      <Button size="sm" variant="outline" onClick={() => void openLink(cli.site)}>
        {t('settings.integrations.install')}
      </Button>
    )
  }
  if (cli) {
    return (
      <Button size="sm" variant="outline" disabled={!projectId} onClick={signIn}>
        {t('settings.integrations.signIn')}
      </Button>
    )
  }
  return (
    key && (
      <Button size="sm" variant="outline" onClick={() => onConnect(key)}>
        {t('settings.integrations.connect')}
      </Button>
    )
  )
}

const LABEL = 'mb-1 block text-[13px] text-muted-foreground'

/** Asks for Linear's key, or Jira's site, email and token; it is checked before it is kept. */
function ConnectDialog({
  source,
  onClose,
  onConnected
}: {
  source: Keyed
  onClose: () => void
  onConnected: () => void
}) {
  const { t } = useTranslation()
  const [site, setSite] = useState('')
  const [user, setUser] = useState('')
  const [secret, setSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const jira = source === 'jira'
  /** Checks the key with the service; a failure stays in the dialog with what was typed. */
  const connect = async () => {
    setBusy(true)
    try {
      await integrationConnect(jira ? { source, site, user, secret } : { source, secret })
      onConnected()
    } catch (e) {
      const failed = e as ApiError
      const wrong = failed.code === 'issues.signed_out'
      setError(wrong ? t('settings.integrations.wrongKey') : errorText(failed))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[460px]">
        <DialogTitle>{t('issues.connect', { source: t(`issues.sources.${source}`) })}</DialogTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void connect()
          }}
        >
          <p className="text-[14px] text-muted-foreground">
            {t(`settings.integrations.${source}Help`)}
          </p>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto self-start p-0"
            onClick={() => void openLink(KEYS[source])}
          >
            {t('settings.integrations.makeKey')}
          </Button>
          {jira && (
            <>
              <label>
                <span className={LABEL}>{t('settings.integrations.site')}</span>
                <Input autoFocus value={site} onChange={(e) => setSite(e.target.value)} />
              </label>
              <label>
                <span className={LABEL}>{t('settings.integrations.user')}</span>
                <Input value={user} onChange={(e) => setUser(e.target.value)} />
              </label>
            </>
          )}
          <label>
            <span className={LABEL}>{t('settings.integrations.key')}</span>
            <Input
              type="password"
              autoComplete="off"
              autoFocus={!jira}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-[13px] text-red">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={busy || !secret.trim() || (jira && !site.trim())}
            >
              {t('settings.integrations.connectNow')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
