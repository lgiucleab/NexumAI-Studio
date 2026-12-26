/** "New issue" (Phase 4 §6.7.2): in the project's repository, a Linear team or a Jira project. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'
import { Textarea } from '../../components/ui/textarea'
import {
  issuesCreate,
  issuesSpaces,
  type ApiError,
  type Issue,
  type IssueSource
} from '../../lib/api'
import { toastError } from '../../lib/toast'
import { Choice } from '../automations/Choice'
import { Failure } from './parts'
import { useReply } from './useReply'

const LABEL = 'mb-1 block text-[13px] text-muted-foreground'

/** The dialog; `onCreated` gets the new issue. */
export function NewIssueDialog({
  source,
  projectId,
  onClose,
  onCreated
}: {
  source: IssueSource
  projectId: string
  onClose: () => void
  onCreated: (issue: Issue) => void
}) {
  const { t } = useTranslation()
  const inRepo = source === 'github' || source === 'gitlab'
  const spaces = useReply(source, () => issuesSpaces(source))
  const [picked, setSpace] = useState('')
  const space = picked || (spaces.data?.[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)

  /** Creates it; a failure keeps what was typed. */
  const create = async () => {
    setBusy(true)
    try {
      onCreated(await issuesCreate(source, projectId, space, title.trim(), body))
    } catch (e) {
      toastError(e as ApiError)
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="w-[520px]">
        <DialogTitle>{t('issues.newIn', { source: t(`issues.sources.${source}`) })}</DialogTitle>
        {spaces.error ? (
          <Failure {...{ source, projectId }} error={spaces.error} onRetry={spaces.reload} />
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              void create()
            }}
          >
            {!inRepo && (
              <Choice
                label={t(source === 'jira' ? 'issues.project' : 'issues.team')}
                value={space}
                options={(spaces.data ?? []).map((s) => ({ value: s.id, label: s.name }))}
                onChange={setSpace}
              />
            )}
            <label>
              <span className={LABEL}>{t('issues.title')}</span>
              <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              <span className={LABEL}>{t('issues.body')}</span>
              <Textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            <DialogFooter>
              <Button type="button" size="sm" variant="ghost" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={busy || !title.trim() || (!inRepo && !space)}
              >
                {t('issues.create')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
