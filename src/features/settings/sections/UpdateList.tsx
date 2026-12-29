/** Settings → About → Updates: the agents, the computers and the app in one list, updated together. */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { usePolicy, usePolicyText } from '../../../lib/policy'
import { useHosts } from '../../../stores/hosts'
import { useSetup } from '../../../stores/setup'
import { setUpdatePrefs, useUpdatePrefs } from '../../updates/prefs'
import { useUpdates } from '../../updates/store'
import { agentsHeld, updateAll, useUpdateAll, type RowUpdate } from '../../updates/updateAll'
import { AskDialog } from '../AskDialog'
import { SettingRow } from '../rows'

/** One thing that updates. */
function Row(p: { name: string; detail: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-0.5 px-3 py-2">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{p.name}</div>
        <div className="text-settings-detail text-muted-foreground">{p.detail}</div>
      </div>
      <span className="text-[13px] text-muted-foreground">{p.children}</span>
    </li>
  )
}

/** The list and its two buttons. */
export function UpdateList({ version }: { version: string | null }) {
  const { t } = useTranslation()
  const { working, agents: went, hosts: hostsWent } = useUpdateAll()
  const { phase, update, checkNow, install } = useUpdates()
  const agents = useSetup((s) => s.agents)
  const hosts = useHosts((s) => s.list)
  const setBy = usePolicyText()
  const held = usePolicy((p) => agentsHeld(p.updates))
  const [looking, setLooking] = useState(false)
  const [asking, setAsking] = useState(false)
  useEffect(() => void useHosts.getState().load(), [])
  const busy = working || looking || phase === 'downloading'
  const said = (how: RowUpdate | undefined) => how && t(`updates.list.${how}`)
  /** Looks for a new version of the app, and reads the rest again. */
  const look = async () => {
    setLooking(true)
    useUpdateAll.setState({ agents: {}, hosts: {} })
    await Promise.all([
      checkNow(true),
      useSetup.getState().loadAgents(),
      useHosts.getState().load()
    ])
    setLooking(false)
  }
  const app = {
    idle: null,
    upToDate: t('updates.list.current'),
    package: null,
    downloading: t('updates.list.updating'),
    failed: t('updates.list.failed'),
    held: update && t('updates.out', { version: update.version }),
    found: update && (
      <span className="text-primary">{t('updates.out', { version: update.version })}</span>
    )
  }[phase]
  return (
    <section data-setting="checkUpdates" aria-label={t('updates.list.title')}>
      <h3 className="mt-4 text-sm font-semibold">{t('updates.list.title')}</h3>
      <p className="mt-0.5 text-settings-detail text-muted-foreground">{t('updates.list.hint')}</p>
      <ul className="mt-2 divide-y divide-border rounded-lg border border-border" aria-busy={busy}>
        {Object.values(agents)
          .filter((a) => a.installed)
          .map((a) => (
            <Row
              key={a.client}
              name={t(`clients.${a.client}`)}
              detail={[a.version, !a.updates ? t('updates.list.own') : held ? setBy : null]
                .filter(Boolean)
                .join(' · ')}
            >
              {said(went[a.client] ?? (working && a.updates && !held ? 'updating' : undefined))}
            </Row>
          ))}
        {hosts
          ?.filter((h) => h.helper === 'on' || h.helper === 'old')
          .map((h) => (
            <Row
              key={h.host.id}
              name={h.host.name}
              detail={
                h.helper === 'old' && h.running > 0
                  ? t('ssh.oldBusy', { n: h.running })
                  : t(`ssh.helper.${h.helper as 'on' | 'old'}`)
              }
            >
              {said(hostsWent[h.host.id])}
            </Row>
          ))}
        <Row
          name={t('app.title')}
          detail={phase === 'package' ? t('errors.update.package') : version}
        >
          {app}
        </Row>
      </ul>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void updateAll().then(setAsking)}>
          {t('updates.list.all')}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void look()}>
          {t('updates.menu')}
        </Button>
      </div>
      {asking && update && (
        <AskDialog
          ask={{
            title: t('updates.ready', { version: update.version }),
            body: t('updates.confirmRunning'),
            yes: t('updates.restartAnyway'),
            run: install
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  )
}

/** Whether test versions are offered too; what an organization decided about updates wins. */
export function TestVersions() {
  const { t } = useTranslation()
  const setBy = usePolicyText()
  const decided = usePolicy((p) => p.updates !== null)
  const on = useUpdatePrefs((s) => s.test) && !decided
  const downloading = useUpdates((s) => s.phase === 'downloading')
  return (
    <SettingRow
      id="testVersions"
      title={t('updates.test.title')}
      description={
        <>
          {t(on ? 'updates.test.onHint' : 'updates.test.hint')}
          {decided && <span className="mt-1 block text-warning">{setBy}</span>}
        </>
      }
    >
      <Switch
        aria-label={t('updates.test.title')}
        checked={on}
        disabled={decided || downloading}
        onCheckedChange={(test) => {
          setUpdatePrefs({ test })
          // What was on offer may be of the other kind.
          useUpdates.setState({ phase: 'idle', update: null })
          void useUpdates.getState().checkNow(false)
        }}
      />
    </SettingRow>
  )
}
