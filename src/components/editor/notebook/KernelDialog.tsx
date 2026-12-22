/** What a notebook asks before it runs: whether to trust it, and to install what is missing. */
import { useTranslation } from 'react-i18next'
import { Button } from '../../ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../ui/dialog'
import { pickPython, pythonName } from './KernelBar'
import { cancel, install, trust, useSession } from './kernel'

/** The question of the notebook `id`, while there is one. */
export function KernelDialog({ id }: { id: string }) {
  const { question } = useSession(id)
  return (
    <Dialog open={!!question} onOpenChange={(open) => !open && cancel(id)}>
      <DialogContent>
        {question?.ask === 'trust' ? <Trust id={id} /> : <Install id={id} />}
      </DialogContent>
    </Dialog>
  )
}

/** "Run code from this notebook?" */
function Trust({ id }: { id: string }) {
  const { t } = useTranslation()
  return (
    <>
      <DialogTitle>{t('notebook.trustTitle')}</DialogTitle>
      <DialogDescription>{t('notebook.trustBody')}</DialogDescription>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => cancel(id)}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" onClick={() => trust(id)}>
          {t('notebook.trustRun')}
        </Button>
      </div>
    </>
  )
}

/** "Install ipykernel?", or a `.venv` for it where Python takes no packages of its own. */
function Install({ id }: { id: string }) {
  const { t } = useTranslation()
  const { question, python } = useSession(id)
  if (question?.ask !== 'install' || !python) {
    return null
  }
  const { managed, busy, error } = question
  const command = `${python.path} -m ${managed ? 'venv .venv' : 'pip install ipykernel'}`
  return (
    <>
      <DialogTitle>{t(managed ? 'notebook.envTitle' : 'notebook.installTitle')}</DialogTitle>
      <DialogDescription>
        {t(managed ? 'notebook.envBody' : 'notebook.installBody', { name: pythonName(python) })}
      </DialogDescription>
      <code className="rounded-md bg-code px-2 py-1.5 font-mono text-[12px] break-words select-text">
        {command}
      </code>
      {error && (
        <pre
          role="alert"
          className="max-h-40 overflow-auto text-[12px] whitespace-pre-wrap text-danger select-text"
        >
          {error}
        </pre>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void pickPython(id)}>
          {t('notebook.choosePython')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => cancel(id)}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void install(id)}>
          {t(busy ? 'notebook.installing' : managed ? 'notebook.makeEnv' : 'notebook.install')}
        </Button>
      </div>
    </>
  )
}
