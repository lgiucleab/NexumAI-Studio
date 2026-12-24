/**
 * The Linux distributions of this computer (WSL, Phase 4 §6.8.8), in Settings → Connections: the ones
 * added as hosts, and the others with a button to add them. Nothing where there is no WSL.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import * as api from '../../lib/api'
import { toastError } from '../../lib/toast'
import { useHosts } from '../../stores/hosts'
import { ROWS } from '../settings/rows'

/** Whether a host is a distribution of this computer. */
export const isWsl = (row: api.HostRow) => row.host.host.startsWith('wsl:')

/** Adds one as a host and connects to it, which starts a stopped one. */
async function add({ host, name }: api.WslDistro) {
  try {
    const id = await api.sshAdd(host, name)
    await useHosts.getState().load()
    await useHosts.getState().connect(id)
  } catch (e) {
    toastError(e as api.ApiError)
  }
}

/** The section; `children` are the rows of those that are hosts. */
export function WslList({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const hosts = useHosts((s) => s.list)
  const [all, setAll] = useState<api.WslDistro[]>([])
  // Read again with the hosts: connecting to one starts it.
  useEffect(() => void api.sshWsl().then(setAll, toastError), [hosts])
  const added = new Set(hosts?.filter(isWsl).map((h) => h.host.host))
  if (!all.length && !added.size) {
    return null
  }
  return (
    <section aria-label={t('ssh.wsl.title')} className="mt-4">
      <h3 className="py-2 text-sm font-semibold">{t('ssh.wsl.title')}</h3>
      <ul className={ROWS}>
        {children}
        {all
          .filter((d) => !added.has(d.host))
          .map((d) => (
            <li key={d.host} aria-label={d.name} className="flex items-center gap-4 py-3">
              <span className="min-w-40 flex-1 truncate text-sm">{d.name}</span>
              <span className="text-[13px] text-muted-foreground">
                {t(d.running ? 'ssh.wsl.running' : 'ssh.wsl.stopped')}
              </span>
              <Button size="xs" variant="outline" onClick={() => void add(d)}>
                {t(d.running ? 'ssh.wsl.add' : 'ssh.wsl.start')}
              </Button>
            </li>
          ))}
      </ul>
      <p className="pt-2 text-[12.5px] text-faint">{t('ssh.wsl.note')}</p>
    </section>
  )
}
