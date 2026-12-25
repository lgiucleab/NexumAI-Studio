/** Asks what to do with a file's unsaved text when its last tab closes (Phase 4 §6.5.1). */
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { useBuffers } from './buffers'
import { answerClose } from './closing'

/** The question, while one is asked. */
export function UnsavedDialog() {
  const { t } = useTranslation()
  const file = useBuffers((s) => (s.closing ? s.files[s.closing.key] : undefined))
  return (
    <Dialog open={!!file} onOpenChange={(open) => !open && void answerClose('cancel')}>
      <DialogContent>
        <DialogTitle>{t('editor.closeTitle', { name: file?.path.split('/').pop() })}</DialogTitle>
        <DialogDescription>
          {t(file?.conflict ? 'editor.closeConflict' : 'editor.closeBody')}
        </DialogDescription>
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => void answerClose('cancel')}>
            {t('common.cancel')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void answerClose('discard')}>
            {t('editor.dontSave')}
          </Button>
          <Button
            size="sm"
            variant={file?.conflict ? 'destructive' : 'default'}
            onClick={() => void answerClose('save')}
          >
            {t(file?.conflict ? 'editor.overwrite' : 'common.save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
