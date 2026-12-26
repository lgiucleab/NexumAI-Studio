/** The SSH hosts in Settings (Phase 4 §6.8.2): how each stands, and what can be done with it. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Private } from '../../components/Private'
import { Button } from '../../components/ui/button'
import { DropdownMenuItem } from '../../components/ui/dropdown-menu'
import * as api from '../../lib/api'
import { errorText, toastError } from '../../lib/toast'
import { useHosts } from '../../stores/hosts'
import { AskDialog, type Ask } from '../settings/AskDialog'
import { OptionsMenu, ROWS, SettingRow } from '../settings/rows'
import { HostAccountsDialog } from './HostAccounts'
import { HostDialog } from './HostDialog'
import { HostDot } from './HostDot'
import { isWsl, WslList } from './WslList'

/** The list and its "Add host". */
export function HostList() {
  const { t } = useTranslation()
  const list = useHosts((s) => s.list)
  const load = useHosts((s) => s.load)
  /** The host in the dialog; null is a new one. */
  const [editing, setEditing] = useState<api.HostRow['host'] | null | undefined>(undefined)
  /** The host whose sign-ins are shown. */
  const [accounts, setAccounts] = useState<api.HostRow['host'] | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  useEffect(() => void load(), [load])
  /** Asks first, then takes it out of the list. */
  const remove = ({ host: { id, name }, machine }: api.HostRow) =>
    setAsk({
      title: t('ssh.removeTitle', { name }),
      body: t(machine ? 'ssh.machines.removeBody' : 'ssh.removeBody'),
      yes: t('common.remove'),
      run: () => api.sshRemove(id).catch((e: api.ApiError) => toastError(e))
    })
  /** Asks first, then has the machine's own script end it. */
  const destroy = ({ id, name }: api.HostRow['host']) =>
    setAsk({
      title: t('ssh.machines.destroyTitle', { name }),
      body: t('ssh.machines.destroyBody'),
      yes: t('ssh.machines.destroyYes'),
      run: () => api.machineDestroy(id).catch((e: api.ApiError) => toastError(e))
    })
  /** Asks first: what runs there ends. */
  const uninstall = ({ id, name }: api.HostRow['host']) =>
    setAsk({
      title: t('ssh.uninstallTitle', { name }),
      body: t('ssh.uninstallBody'),
      yes: t('common.remove'),
      run: () => api.sshUninstall(id).catch((e: api.ApiError) => toastError(e))
    })
  /** A host's row, with what its menu does. */
  const rowOf = (row: api.HostRow) => (
    <Row
      key={row.host.id}
      row={row}
      onAccounts={() => setAccounts(row.host)}
      onRename={() => setEditing(row.host)}
      onRemove={() => remove(row)}
      onDestroy={() => destroy(row.host)}
      onUninstall={() => uninstall(row.host)}
    />
  )
  const ssh = list?.filter((row) => !isWsl(row))
  return (
    <section data-setting="sshHosts" aria-label={t('ssh.hosts')} className="mt-5">
      <header className="flex items-center justify-between py-2">
        <h3 className="text-sm font-semibold">{t('ssh.hosts')}</h3>
        <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
          {t('ssh.addHost')}
        </Button>
      </header>
      {ssh?.length === 0 ? (
        <SettingRow title={t('ssh.empty')} description={t('ssh.emptyHint')} />
      ) : (
        <ul className={ROWS}>{ssh?.map(rowOf)}</ul>
      )}
      <WslList>{list?.filter(isWsl).map(rowOf)}</WslList>
      {editing !== undefined && <HostDialog host={editing} onClose={() => setEditing(undefined)} />}
      {accounts && <HostAccountsDialog host={accounts} onClose={() => setAccounts(null)} />}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </section>
  )
}

/** One host. */
function Row(p: {
  row: api.HostRow
  onAccounts: () => void
  onRename: () => void
  onRemove: () => void
  onDestroy: () => void
  onUninstall: () => void
}) {
  const { t } = useTranslation()
  const { host, state, error, address, through, helper, running } = p.row
  const linked = state === 'on' || state === 'connecting'
  return (
    <li aria-label={host.name} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
      <div className="min-w-40 flex-1">
        <div className="truncate text-sm">{host.name}</div>
        <div className="truncate text-[13px] text-muted-foreground">
          <Private>
            {through ? t('ssh.through', { host: through }) : (address ?? host.host)}
          </Private>
        </div>
      </div>
      <div className="max-w-60 text-[13px]">
        <span className="flex items-center gap-2" role="status">
          <HostDot state={state} />
          {t(`ssh.state.${state}`)}
        </span>
        {helper && (
          <span className="block text-[13px] text-muted-foreground">
            {running > 0
              ? t(helper === 'old' ? 'ssh.oldBusy' : 'ssh.running', { n: running })
              : t(`ssh.helper.${helper}`)}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {!linked && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void useHosts.getState().connect(host.id)}
          >
            {t('ssh.connect')}
          </Button>
        )}
        {helper === 'old' && (
          <Button
            size="sm"
            variant="outline"
            aria-label={t('ssh.updateHelper')}
            disabled={running > 0}
            onClick={() =>
              useHosts.getState().askInstall({ id: host.id, name: host.name, old: true })
            }
          >
            {t('ssh.update')}
          </Button>
        )}
        <OptionsMenu label={t('accounts.menu', { name: host.name })}>
          {state !== 'off' && (
            <DropdownMenuItem
              onSelect={() =>
                void api.sshDisconnect(host.id).catch((e: api.ApiError) => toastError(e))
              }
            >
              {t('ssh.disconnect')}
            </DropdownMenuItem>
          )}
          {(helper === 'missing' || helper === 'old') && (
            <DropdownMenuItem
              onSelect={() =>
                useHosts
                  .getState()
                  .askInstall({ id: host.id, name: host.name, old: helper === 'old' })
              }
            >
              {t(helper === 'old' ? 'ssh.updateHelper' : 'ssh.installHelper')}
            </DropdownMenuItem>
          )}
          {helper === 'on' && (
            <>
              <DropdownMenuItem onSelect={p.onAccounts}>{t('ssh.accounts')}</DropdownMenuItem>
              <DropdownMenuItem onSelect={p.onUninstall}>{t('ssh.removeHelper')}</DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={p.onRename}>{t('ssh.rename')}</DropdownMenuItem>
          {p.row.machine && (
            <DropdownMenuItem variant="destructive" onSelect={p.onDestroy}>
              {t('ssh.machines.destroy')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onSelect={p.onRemove}>
            {t('common.remove')}
          </DropdownMenuItem>
        </OptionsMenu>
      </div>
      {error && (
        <p role="alert" className="w-full text-[13px] text-red">
          {errorText(error)}
        </p>
      )}
    </li>
  )
}
