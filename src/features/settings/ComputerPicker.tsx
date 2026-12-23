/**
 * Settings for each computer (Phase 5 row 9): the picker in the window's header, shown on the
 * pages that differ by computer once there is an SSH host or a WSL distribution, and what those
 * pages show for a host.
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { Account, HostRow } from '../../lib/api'
import { isOn, useHosts } from '../../stores/hosts'
import { useSettings, type SectionId } from '../../stores/settings'
import { SignInDialog } from '../accounts/SignInDialog'
import { HostAccounts } from '../ssh/HostAccounts'
import { HostDot } from '../ssh/HostDot'

/** The pages whose content differs by computer. */
const BY_COMPUTER: SectionId[] = ['agents', 'accounts']
/** This computer in the picker: Radix takes no empty value. */
const HERE = 'here'

/** The host whose page is shown; undefined for this computer, or once the host is gone. */
export function usePickedHost(): HostRow | undefined {
  const section = useSettings((s) => s.section)
  const id = useSettings((s) => s.host)
  const row = useHosts((s) => s.list?.find((h) => h.host.id === id))
  return BY_COMPUTER.includes(section) ? row : undefined
}

/** The picker; nothing without a host, or on a page that is the same for every computer. */
export function ComputerPicker() {
  const { t } = useTranslation()
  const section = useSettings((s) => s.section)
  const hosts = useHosts((s) => s.list)
  const picked = usePickedHost()
  if (!hosts?.length || !BY_COMPUTER.includes(section)) {
    return null
  }
  return (
    <span className="flex items-center gap-2 text-[13px] font-normal">
      <span aria-hidden className="text-muted-foreground">
        {t('settings.computer')}
      </span>
      <Select
        value={picked?.host.id ?? HERE}
        onValueChange={(id) => useSettings.setState({ host: id === HERE ? null : id })}
      >
        <SelectTrigger size="sm" className="max-w-56" aria-label={t('settings.computer')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value={HERE}>{t('ssh.here')}</SelectItem>
          {hosts.map(({ host, state }) => (
            <SelectItem key={host.id} value={host.id}>
              <HostDot state={state} />
              <span className="truncate">{host.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </span>
  )
}

/** The agents on a host with their sign-ins (one per CLI there), or what the host lacks first. */
export function HostPage({ row }: { row: HostRow }) {
  const { t } = useTranslation()
  const { host, state, helper } = row
  const [signIn, setSignIn] = useState<Account | null>(null)
  if (isOn(row)) {
    return (
      <>
        <HostAccounts host={host} onSignIn={setSignIn} />
        {signIn && <SignInDialog account={signIn} onClose={() => setSignIn(null)} />}
      </>
    )
  }
  const old = helper === 'old'
  const noHelper = state === 'on' && (old || helper === 'missing')
  return (
    <div className="flex items-center gap-3 text-[13.5px]">
      <HostDot state={state} />
      <span role="status" className="flex-1">
        {t(noHelper ? `ssh.helper.${helper}` : `ssh.state.${state}`)}
      </span>
      {noHelper ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => useHosts.getState().askInstall({ id: host.id, name: host.name, old })}
        >
          {t(old ? 'ssh.updateHelper' : 'ssh.installHelper')}
        </Button>
      ) : (
        state === 'off' && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => void useHosts.getState().connect(host.id)}
          >
            {t('ssh.connect')}
          </Button>
        )
      )}
    </div>
  )
}
