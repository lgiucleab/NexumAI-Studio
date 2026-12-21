/**
 * The approval prompt before a repo file's setup or archive script runs (Orca's trust
 * dialog): the commands, then Don't run, Run once or Always trust. Closing it is Don't run.
 */
import { Button } from '@/components/ui/button'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import { useHooks } from '../../stores/hooks'

/** The prompt; shows while the hooks store has a request open. */
export function HookTrustDialog() {
  const { t } = useTranslation()
  const req = useHooks((s) => s.trust)
  const answer = useHooks((s) => s.answer)
  if (!req) {
    return null
  }
  const vars = { project: req.project, file: req.fileName }
  const title = req.changed ? `hooks.trust.${req.kind}ChangedTitle` : `hooks.trust.${req.kind}Title`
  return (
    <Dialog open onOpenChange={(o) => !o && answer('skip')}>
      <DialogContent className="w-[460px]" showCloseButton={false}>
        <DialogTitle>{t(title, vars)}</DialogTitle>
        <DialogDescription>
          {req.changed
            ? t('hooks.trust.changedBody', vars)
            : t(`hooks.trust.${req.kind}Body`, vars)}
        </DialogDescription>
        <div className="rounded-md border border-border bg-muted/35 px-3 py-2">
          <div className="mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {t(`hooks.trust.${req.kind}Script`)}
          </div>
          <pre className="max-h-48 overflow-auto font-mono text-[12px] break-all whitespace-pre-wrap text-foreground">
            {req.script}
          </pre>
        </div>
        <p className="text-[12px] text-muted-foreground">{t('hooks.trust.alwaysScope', vars)}</p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => answer('skip')}>
            {t('hooks.trust.skip')}
          </Button>
          <Button variant="secondary" onClick={() => answer('once')}>
            {t('hooks.trust.once')}
          </Button>
          <Button autoFocus onClick={() => answer('trust')}>
            {t('hooks.trust.always')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
