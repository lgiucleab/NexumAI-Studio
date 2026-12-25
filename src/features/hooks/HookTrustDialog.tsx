/**
 * The approval prompt before a repo file's setup or archive script runs (Orca's trust
 * dialog): the commands, then Don't run or Run once, and a box to not ask again. Closing it is
 * Don't run.
 */
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '../../components/ui/dialog'
import { useHooks, type TrustRequest } from '../../stores/hooks'

/** The prompt; shows while the hooks store has a request open. */
export function HookTrustDialog() {
  const req = useHooks((s) => s.trust)
  // Each request starts with the box empty.
  return req && <Ask key={req.project + req.kind + req.script} req={req} />
}

/** The dialog about `req`. */
function Ask({ req }: { req: TrustRequest }) {
  const { t } = useTranslation()
  const id = useId()
  const answer = useHooks((s) => s.answer)
  const [always, setAlways] = useState(false)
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
          <div className="mb-1 text-[12px] text-muted-foreground">
            {t(`hooks.trust.${req.kind}Script`)}
          </div>
          <pre className="max-h-48 overflow-auto font-mono text-[12px] break-all whitespace-pre-wrap text-foreground">
            {req.script}
          </pre>
        </div>
        <div className="flex items-start gap-2.5">
          <Checkbox
            id={id}
            className="mt-0.5"
            checked={always}
            aria-describedby={`${id}-scope`}
            onCheckedChange={(on) => setAlways(on === true)}
          />
          <div>
            <label htmlFor={id} className="text-sm">
              {t('hooks.trust.dontAsk', vars)}
            </label>
            <p id={`${id}-scope`} className="text-[12px] text-muted-foreground">
              {t('hooks.trust.alwaysScope', vars)}
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => answer('skip')}>
            {t('hooks.trust.skip')}
          </Button>
          <Button autoFocus onClick={() => answer(always ? 'trust' : 'once')}>
            {t(always ? 'hooks.trust.run' : 'hooks.trust.once')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
