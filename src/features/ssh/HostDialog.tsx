/**
 * Adds an SSH host (Phase 4 §6.8.2), picked from the user's SSH config or typed, or gives one
 * another name. A new host is connected right away.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import * as api from '../../lib/api'
import { cn } from '../../lib/cn'
import { errorText } from '../../lib/toast'
import { useHosts } from '../../stores/hosts'
import { useReply } from '../issues/useReply'

const LABEL = 'mb-1 block text-[13px] text-muted-foreground'
/** How many hosts of the config are shown before the search is needed. */
const SHOWN = 50

/** The dialog; `host` is the one to rename, or null for a new one. */
export function HostDialog({
  host,
  onClose
}: {
  host: api.HostRow['host'] | null
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [address, setAddress] = useState('')
  const [name, setName] = useState(host?.name ?? '')
  const [error, setError] = useState<api.ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  /** Saves it; a failure stays in the dialog with what was typed. */
  const save = async () => {
    setBusy(true)
    try {
      if (host) {
        await api.sshRename(host.id, name)
      } else {
        const id = await api.sshAdd(address, name)
        await useHosts.getState().load()
        void useHosts.getState().connect(id)
      }
      onClose()
    } catch (e) {
      setError(e as api.ApiError)
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[440px]" aria-describedby={undefined}>
        <DialogTitle>{t(host ? 'ssh.rename' : 'ssh.addHost')}</DialogTitle>
        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          {!host && (
            <>
              <FromConfig
                picked={address}
                onPick={(alias) => {
                  setAddress(alias)
                  setName(alias)
                  setError(null)
                }}
              />
              <label>
                <span className={LABEL}>{t('ssh.typeIt')}</span>
                <Input
                  value={address}
                  placeholder={t('ssh.addressHint')}
                  spellCheck={false}
                  autoCapitalize="off"
                  onChange={(e) => {
                    setAddress(e.target.value)
                    setError(null)
                  }}
                />
              </label>
            </>
          )}
          <label>
            <span className={LABEL}>{t('ssh.name')}</span>
            <Input value={name} placeholder={address} onChange={(e) => setName(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="text-[13px] text-red">
              {errorText(error)}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={busy || !(host ? name : address).trim()}>
              {t(host ? 'common.save' : 'ssh.addYes')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** The hosts of the user's SSH config; nothing when it names none. */
function FromConfig({ picked, onPick }: { picked: string; onPick: (alias: string) => void }) {
  const { t } = useTranslation()
  const { data } = useReply('ssh-config', api.sshConfigHosts)
  const added = useHosts((s) => s.list)
  const [query, setQuery] = useState('')
  if (!data?.length) {
    return null
  }
  const found = data.filter((h) => h.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div role="group" aria-label={t('ssh.fromConfig')}>
      <span className={LABEL}>{t('ssh.fromConfig')}</span>
      <Input
        type="search"
        aria-label={t('ssh.configSearch')}
        placeholder={t('ssh.configSearch')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="mt-1.5 max-h-44 overflow-y-auto">
        {found.slice(0, SHOWN).map((alias) => {
          const has = added?.some((h) => h.host.host === alias)
          return (
            <li key={alias}>
              <button
                type="button"
                disabled={has}
                aria-pressed={picked === alias}
                onClick={() => onPick(alias)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] enabled:hover:bg-accent disabled:text-faint',
                  picked === alias && 'bg-accent'
                )}
              >
                <span className="min-w-0 flex-1 truncate">{alias}</span>
                {has && <span className="text-[12px]">{t('ssh.added')}</span>}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
