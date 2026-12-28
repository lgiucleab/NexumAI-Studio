/** Publish to GitHub: the name and who can see it, for a project with no copy there yet. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { scmPublish, type GitTarget } from '../../lib/api'
import { useApp } from '../../stores/app'
import type { Scm } from './useScm'

/** GitHub's own rule for a name, with or without its owner. */
const NAME = /^[\w.][\w.-]*(\/[\w.][\w.-]*)?$/

/** The dialog; `project` gives the first name to propose. */
export function PublishDialog({
  target,
  project,
  run,
  onClose
}: {
  target: GitTarget
  project: string
  run: Scm['run']
  onClose: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(() => project.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, ''))
  const [isPrivate, setIsPrivate] = useState(true)
  const publish = async () => {
    if (!(await run('publishRepo', () => scmPublish(target, name.trim(), isPrivate)))) {
      // The repository may be there with only the push missing: then Push is offered.
      await useApp.getState().refreshGit(target)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle>{t('scm.action.publishRepo')}</DialogTitle>
        <DialogDescription>{t('scm.publish.text')}</DialogDescription>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            onClose()
            void publish()
          }}
        >
          <label htmlFor={id} className="-mb-2 text-[13px] text-muted-foreground">
            {t('scm.publish.name')}
          </label>
          <Input id={id} value={name} onChange={(e) => setName(e.target.value)} />
          <label className="flex items-center gap-2 text-[13px]">
            <Checkbox checked={isPrivate} onCheckedChange={(v) => setIsPrivate(v === true)} />
            {t('scm.publish.private')}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!NAME.test(name.trim())}>
              {t('scm.publish.confirm')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
