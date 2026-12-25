/** Asks before "Rewind to here" (Phase 4 §6.2.3), and whether the files go back too. */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Checkbox } from '../../components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { rewindCheck, type RewindCheck } from '../../lib/api'
import { rewind, type RewindTarget } from './rewind'

/** The question, open while mounted. The files stay unless ticked, each time. */
export function RewindDialog({ target, onClose }: { target: RewindTarget; onClose: () => void }) {
  const { t } = useTranslation()
  const id = useId()
  const [files, setFiles] = useState(false)
  const [check, setCheck] = useState<RewindCheck | null>(null)
  const { sessionId, index, text } = target
  useEffect(() => {
    let current = true
    rewindCheck(sessionId, index, text)
      // Going back itself says what is wrong; the files then simply stay.
      .catch((): RewindCheck => ({ files: null, kept: 'no_snapshot' }))
      .then((c) => current && setCheck(c))
    return () => {
      current = false
    }
  }, [sessionId, index, text])
  const note = !check
    ? t('rewind.checking')
    : check.kept
      ? t(`rewind.kept.${check.kept}`)
      : check.files
        ? t('rewind.count', { n: check.files })
        : t('rewind.none')
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogTitle>{t('rewind.title')}</DialogTitle>
        <DialogDescription>{t('rewind.body')}</DialogDescription>
        <div className="flex items-start gap-2.5 rounded-lg border border-border p-3">
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={files}
            disabled={!check?.files}
            aria-describedby={`${id}-note`}
            onCheckedChange={(on) => setFiles(on === true)}
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <label htmlFor={id} className="text-[14px]">
              {t('rewind.files')}
            </label>
            <p id={`${id}-note`} aria-live="polite" className="text-[13px] text-muted-foreground">
              {note}
              {files && <span className="block text-warning">{t('rewind.own')}</span>}
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            variant={files ? 'destructive' : 'default'}
            autoFocus
            onClick={() => {
              onClose()
              void rewind(target, files)
            }}
          >
            {t(files ? 'rewind.runFiles' : 'rewind.run')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
