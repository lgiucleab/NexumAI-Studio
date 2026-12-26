/**
 * The warning over a file that changed on disk while it has unsaved text (Phase 4 §6.5.1), after
 * Orca's: compare, take the file's version, replace it, or keep typing.
 */
import { lazy, useState } from 'react'
import { Part } from '../../components/Part'
import { TriangleAlertIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'
import { withMonaco } from '../../lib/editor/nls'
import { keepEdits, readDisk, reloadBuffer, saveBuffer, type FileBuffer } from './buffers'

const CompareEditor = lazy(() => withMonaco(() => import('../../components/editor/CompareEditor')))

/** The bar, for the open file `id`. */
export function ConflictBar({ id, buffer }: { id: string; buffer: FileBuffer }) {
  const { t } = useTranslation()
  const [theirs, setTheirs] = useState<string | null>(null)
  const gone = buffer.disk === null
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-warning/30 bg-warning/10 px-3 py-2 text-[13px]"
    >
      <TriangleAlertIcon aria-hidden className="size-3.5 flex-none text-warning" />
      <span className="min-w-[200px] flex-1">
        {gone ? t('editor.gone') : t('editor.changed', { name: buffer.path.split('/').pop() })}
      </span>
      <span className="flex flex-wrap gap-1">
        <Button
          size="xs"
          variant={gone ? 'default' : 'destructive-chip'}
          onClick={() => void saveBuffer(id, true)}
        >
          {t(gone ? 'editor.restore' : 'editor.overwrite')}
        </Button>
        {!gone && (
          <Button
            size="xs"
            variant="ghost"
            title={t('editor.keepHint')}
            onClick={() => void keepEdits(id)}
          >
            {t('editor.keep')}
          </Button>
        )}
        {!gone && (
          <>
            <Button size="xs" variant="outline" onClick={() => void reloadBuffer(id)}>
              {t('editor.reload')}
            </Button>
            <Button size="xs" onClick={() => void readDisk(buffer).then(setTheirs)}>
              {t('editor.compare')}
            </Button>
          </>
        )}
      </span>
      <Dialog open={theirs !== null} onOpenChange={(open) => !open && setTheirs(null)}>
        <DialogContent className="flex h-[80vh] w-[min(1100px,92vw)] max-w-none flex-col sm:max-w-none">
          <DialogTitle>{t('editor.compareTitle', { path: buffer.path })}</DialogTitle>
          <DialogDescription>{t('editor.compareBody')}</DialogDescription>
          <div className="min-h-0 flex-1 overflow-hidden rounded-md border border-border">
            <Part>
              {theirs !== null && (
                <CompareEditor path={buffer.path} left={theirs} right={buffer.text} />
              )}
            </Part>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
