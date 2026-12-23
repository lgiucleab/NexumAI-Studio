/**
 * The cloud machines a project's repo file can make, in "Run on" (Phase 4 §6.8.9, experimental).
 * The scripts are shown and approved before they run; a machine is an SSH host once it is made.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { create } from 'zustand'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Separator } from '../../components/ui/separator'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner'
import * as api from '../../lib/api'
import { toastError } from '../../lib/toast'
import { approval } from '../../stores/hooks'
import { useHosts } from '../../stores/hosts'

/** The machines being made: that goes on when the popover closes. */
const useMaking = create<{ all: string[] }>()(() => ({ all: [] }))
const keyOf = (projectId: string, name: string) => `${projectId}:${name}`

/** Asks if it has to, makes the machine, then connects to it. */
async function make(projectId: string, machine: api.MachinePlan) {
  const key = keyOf(projectId, machine.name)
  try {
    const ok = await approval(machine, 'machine', projectId)
    if (!ok.run) {
      return
    }
    useMaking.setState((s) => ({ all: [...s.all, key] }))
    const id = await api.machineCreate(projectId, machine.name, ok.approvedOnce)
    if (id) {
      await useHosts.getState().load()
      void useHosts.getState().connect(id)
    }
  } catch (e) {
    toastError(e as api.ApiError)
  } finally {
    useMaking.setState((s) => ({ all: s.all.filter((k) => k !== key) }))
  }
}

/** The list; nothing for a project without any. `onAsk` makes room for the question. */
export function Machines({ projectId, onAsk }: { projectId: string; onAsk: () => void }) {
  const { t } = useTranslation()
  const [machines, setMachines] = useState<api.MachinePlan[]>([])
  const making = useMaking((s) => s.all)
  useEffect(() => void api.machinesList(projectId).then(setMachines, toastError), [projectId])
  if (!machines.length) {
    return null
  }
  return (
    <section aria-label={t('ssh.machines.title')}>
      <Separator className="my-1" />
      <div className="flex items-center gap-2 px-2 pb-0.5 text-[12px] text-muted-foreground">
        {t('ssh.machines.title')}
        <Badge variant="compactOutline">{t('ssh.machines.experimental')}</Badge>
      </div>
      {machines.map((m) => {
        const busy = making.includes(keyOf(projectId, m.name))
        return (
          <div key={m.name} className="flex items-center gap-2 px-2 py-1 text-[13px]">
            <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{m.name}</span>
            {busy && (
              <span role="status" className="flex items-center gap-1.5 text-muted-foreground">
                <LoadingSpinner />
                {t('ssh.machines.creating')}
              </span>
            )}
            {busy ? (
              <Button
                size="xs"
                variant="outline"
                aria-label={t('ssh.machines.stop', { name: m.name })}
                onClick={() => void api.machineStop(projectId, m.name).catch(toastError)}
              >
                {t('ssh.machines.stopShort')}
              </Button>
            ) : (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  if (!m.trusted) {
                    onAsk()
                  }
                  void make(projectId, m)
                }}
              >
                {t('ssh.machines.create')}
              </Button>
            )}
          </div>
        )
      })}
      <p className="px-2 pb-1 text-[12px] text-faint">{t('ssh.machines.note')}</p>
    </section>
  )
}
