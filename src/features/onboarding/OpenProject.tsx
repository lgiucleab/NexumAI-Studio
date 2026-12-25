/** The second question: which folder to open. One that is here, a copy from GitHub, or a new one. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '../../components/Field'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { projectsClone, projectsCreate, projectsPickFolder, type ApiError } from '../../lib/api'
import { errorText } from '../../lib/toast'
import { useApp } from '../../stores/app'
import { Card, FirstScreen } from './Cards'

/** What a link looks like. */
const EXAMPLE = 'https://github.com/owner/project'

/** The three ways. */
export function OpenProject() {
  const { t } = useTranslation()
  const [making, setMaking] = useState<'clone' | 'empty' | null>(null)
  return (
    <FirstScreen title={t('onboarding.open.title')} body={t('onboarding.open.body')}>
      <div className="grid gap-2.5 sm:grid-cols-3">
        <Card
          title={t('onboarding.open.folder')}
          hint={t('onboarding.open.folderHint')}
          onClick={() => void useApp.getState().addProject()}
        />
        <Card
          title={t('onboarding.open.clone')}
          hint={t('onboarding.open.cloneHint')}
          onClick={() => setMaking('clone')}
        />
        <Card
          title={t('onboarding.open.empty')}
          hint={t('onboarding.open.emptyHint')}
          onClick={() => setMaking('empty')}
        />
      </div>
      {making && <NewFolder kind={making} onClose={() => setMaking(null)} />}
    </FirstScreen>
  )
}

/** Asks for the link or the name, then for the place, and opens what was made. */
function NewFolder({ kind, onClose }: { kind: 'clone' | 'empty'; onClose: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Asks where, then makes it; what is wrong is said here. */
  async function make() {
    setError(null)
    try {
      const parent = await projectsPickFolder()
      if (!parent) {
        return
      }
      setBusy(true)
      const project = await (kind === 'clone' ? projectsClone : projectsCreate)(parent, text)
      await useApp.getState().projectAdded(project)
      onClose()
    } catch (e) {
      setError(errorText(e as ApiError))
    } finally {
      setBusy(false)
    }
  }

  return (
    // It stays while it copies: closing it would not stop git.
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <DialogTitle>{t(`onboarding.open.${kind}`)}</DialogTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void make()
          }}
        >
          <Field
            label={t(kind === 'clone' ? 'onboarding.open.link' : 'onboarding.open.name')}
            htmlFor={id}
            hint={t('onboarding.open.where')}
          >
            <Input
              autoFocus
              id={id}
              aria-describedby={`${id}-hint`}
              placeholder={kind === 'clone' ? EXAMPLE : undefined}
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          {error && (
            <p role="alert" className="text-[13px] text-red">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy || !text.trim()}>
              {t(busy ? 'onboarding.open.copying' : 'onboarding.open.choose')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
