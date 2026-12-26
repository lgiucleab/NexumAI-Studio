/** Asks before the helper goes to a host (Phase 4 §6.8.3), and says what it is. */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckIcon } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import * as api from '../../lib/api'
import { errorText } from '../../lib/toast'
import { useHosts } from '../../stores/hosts'

/** What the user should know before the yes. */
const FACTS = ['place', 'port', 'stays', 'ends'] as const

/** The question, while there is one. */
export function InstallDialog() {
  const { t } = useTranslation()
  const host = useHosts((s) => s.installing)
  const close = () => useHosts.getState().askInstall(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<api.ApiError | null>(null)
  useEffect(() => setError(null), [host])
  if (!host) {
    return null
  }
  /** Installs it; a failure stays in the dialog. */
  const install = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.sshInstall(host.id)
      close()
    } catch (e) {
      setError(e as api.ApiError)
    }
    setBusy(false)
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent aria-describedby={undefined} showCloseButton={false}>
        <DialogTitle>
          {t(host.old ? 'ssh.updateTitle' : 'ssh.installTitle', { name: host.name })}
        </DialogTitle>
        <p className="text-[14px] text-muted-foreground">
          {t(host.old ? 'ssh.updateBody' : 'ssh.installBody')}
        </p>
        <ul className="flex flex-col gap-1.5 text-[13px]">
          {FACTS.map((fact) => (
            <li key={fact} className="flex gap-2">
              <CheckIcon aria-hidden className="mt-0.5 size-3.5 flex-none text-green" />
              {t(`ssh.facts.${fact}`)}
            </li>
          ))}
        </ul>
        <p className="text-[13px] text-faint">{t('ssh.removeLater')}</p>
        {error && (
          <p role="alert" className="text-[13px] text-red">
            {errorText(error)}
          </p>
        )}
        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={busy} onClick={close}>
            {t('ssh.notNow')}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void install()}>
            {t(busy ? 'ssh.installingNow' : host.old ? 'ssh.update' : 'ssh.install')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
