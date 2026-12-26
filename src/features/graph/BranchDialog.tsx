/** Asks for the name of a branch that starts at a commit of the Git graph. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '../../components/Field'
import { Button } from '../../components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import type { GraphCommit } from '../../lib/api'
import { short } from './actions'

/** Props: the commit (null: closed), closing, and making the branch (whether it was made). */
type Props = {
  commit: GraphCommit | null
  onClose: () => void
  onName: (commit: GraphCommit, name: string) => Promise<boolean>
}

/** The dialog. */
export function BranchDialog({ commit, onClose, onName }: Props) {
  const { t } = useTranslation()
  return (
    <Dialog open={commit !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('graph.newBranch')}</DialogTitle>
          <DialogDescription>
            {commit && t('graph.newBranchAt', { id: short(commit.id), subject: commit.subject })}
          </DialogDescription>
        </DialogHeader>
        {commit && <NameForm commit={commit} onClose={onClose} onName={onName} />}
      </DialogContent>
    </Dialog>
  )
}

/** The name and its buttons; stays open when git refuses the name. */
function NameForm({ commit, onClose, onName }: Props & { commit: GraphCommit }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    if (await onName(commit, name.trim())) {
      onClose()
    } else {
      setBusy(false)
    }
  }
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Field label={t('graph.branchName')} htmlFor={id}>
        <Input
          autoFocus
          value={name}
          id={id}
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('graph.cancel')}
        </Button>
        <Button type="submit" disabled={busy || !name.trim()}>
          {t('graph.create')}
        </Button>
      </DialogFooter>
    </form>
  )
}
