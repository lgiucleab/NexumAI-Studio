/**
 * The ports of a connected SSH host, in the status bar's Ports list (Phase 4 §6.8.7): what
 * listens there, and which of it is open on this computer.
 */
import { type FormEvent, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import * as api from '../../lib/api'
import { errorText } from '../../lib/toast'

/** The columns: there, program, here, the button. */
const COLUMNS = 'grid grid-cols-[52px_minmax(0,1fr)_112px_76px] items-center gap-2 px-3'
/** The highest port. */
const LAST = 65_535

/** Where a forwarded port is on this computer. */
const localAddress = (port: number) => `localhost:${port}`

/** One host's ports. `onOpen` shows an address of this computer. */
export function HostPorts({
  host,
  onOpen
}: {
  host: api.HostRow['host']
  onOpen: (url: string) => void
}) {
  const { t } = useTranslation()
  const [ports, setPorts] = useState<api.HostPort[] | null>(null)
  const [adding, setAdding] = useState(false)
  // Shown in here: a toast would be under this list.
  const [error, setError] = useState<api.ApiError | null>(null)
  const load = useCallback(() => api.sshPorts(host.id).then(setPorts, setError), [host.id])
  useEffect(() => void load(), [load])
  /** Opens or closes a port, then reads the list again. True when it worked. */
  async function change(run: () => Promise<unknown>): Promise<boolean> {
    setError(null)
    try {
      await run()
      return true
    } catch (e) {
      setError(e as api.ApiError)
      return false
    } finally {
      await load()
    }
  }
  const title = t('ssh.ports.title', { name: host.name })
  return (
    <section aria-label={title} className="border-t border-border pb-1.5">
      <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-medium">
        {title}
        <Button
          size="xs"
          variant="outline"
          aria-expanded={adding}
          onClick={() => setAdding(!adding)}
        >
          {t('ssh.ports.add')}
        </Button>
      </div>
      {adding && (
        <Add
          name={host.name}
          onAdd={async (there, here) => {
            if (await change(() => api.sshForward(host.id, there, here))) {
              setAdding(false)
            }
          }}
        />
      )}
      {error && (
        <p role="alert" className="px-3 pb-1.5 text-red">
          {errorText(error)}
        </p>
      )}
      {ports === null ? null : ports.length === 0 ? (
        <p className="px-3 py-1.5 text-muted-foreground">{t('ssh.ports.none')}</p>
      ) : (
        <div role="table" aria-label={title}>
          <div role="row" className={`${COLUMNS} py-1 text-[11px] text-muted-foreground`}>
            <span role="columnheader">{t('ssh.ports.there')}</span>
            <span role="columnheader">{t('ssh.ports.program')}</span>
            <span role="columnheader">{t('ssh.ports.here')}</span>
          </div>
          {ports.map(({ there, program, here }) => (
            <div key={there} role="row" className={`${COLUMNS} py-0.5`}>
              <span role="cell" className="font-mono font-semibold">
                {there}
              </span>
              <span role="cell" className="truncate">
                {program ?? t('statusBar.ports.unknown')}
              </span>
              <span role="cell" className="truncate">
                {here && (
                  <button
                    type="button"
                    title={t('statusBar.ports.open')}
                    className="font-mono text-attention hover:underline"
                    onClick={() => onOpen(`http://${localAddress(here)}`)}
                  >
                    {localAddress(here)}
                  </button>
                )}
              </span>
              <span role="cell" className="text-right">
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={t(here ? 'ssh.ports.stopPort' : 'ssh.ports.forwardPort', {
                    port: there
                  })}
                  onClick={() =>
                    void change(() =>
                      here ? api.sshUnforward(host.id, there) : api.sshForward(host.id, there, null)
                    )
                  }
                >
                  {t(here ? 'ssh.ports.stop' : 'ssh.ports.forward')}
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="px-3 pt-1.5 text-[11px] text-muted-foreground">{t('ssh.ports.onlyHere')}</p>
    </section>
  )
}

/** The fields for a port that is not in the list, or that needs a number of its own here. */
function Add(p: { name: string; onAdd: (there: number, here: number | null) => Promise<void> }) {
  const { t } = useTranslation()
  const [there, setThere] = useState('')
  const [here, setHere] = useState('')
  /** Hands the numbers on; the fields refuse anything else. */
  function submit(e: FormEvent) {
    e.preventDefault()
    void p.onAdd(Number(there), here ? Number(here) : null)
  }
  const field = { type: 'number', min: 1, max: LAST, className: 'h-7 text-xs' }
  return (
    <form onSubmit={submit} className="flex items-end gap-2 px-3 pb-2">
      <label className="min-w-0 flex-1 text-[11px] text-muted-foreground">
        {t('ssh.ports.thereLabel', { name: p.name })}
        <Input {...field} required value={there} onChange={(e) => setThere(e.target.value)} />
      </label>
      <label className="min-w-0 flex-1 text-[11px] text-muted-foreground">
        {t('ssh.ports.hereLabel')}
        <Input {...field} value={here} onChange={(e) => setHere(e.target.value)} />
      </label>
      <Button variant="outline" type="submit" size="xs">
        {t('ssh.ports.forward')}
      </Button>
    </form>
  )
}
