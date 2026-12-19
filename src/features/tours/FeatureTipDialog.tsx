/**
 * The feature-tip frame: "Tip", a title, a line of copy and the actions on the left, a visual on
 * the right (spec 4.6).
 *
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lightbulb } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog'

/** One tip's dialog; "Maybe later" and ✕ close it, the action runs the feature's first step. */
export function FeatureTipDialog({
  open,
  onClose,
  title,
  body,
  action,
  visual
}: {
  open: boolean
  onClose: () => void
  title: string
  body: string
  action: { label: string; run: () => void }
  visual: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100vh-2rem)] gap-0 overflow-hidden p-0 sm:max-w-4xl md:h-[min(27rem,calc(100vh-2rem))] md:flex-row">
        <div className="flex flex-col justify-between overflow-y-auto px-8 py-9 md:basis-1/2">
          <div>
            <div className="mb-2 flex h-5 items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Lightbulb aria-hidden className="size-4" />
              {t('tips.eyebrow')}
            </div>
            <DialogTitle className="text-2xl font-semibold tracking-tight">{title}</DialogTitle>
            <DialogDescription className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {body}
            </DialogDescription>
          </div>
          <div className="mt-6 flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>
              {t('tips.later')}
            </Button>
            <Button
              onClick={() => {
                onClose()
                action.run()
              }}
            >
              {action.label}
            </Button>
          </div>
        </div>
        <div className="hidden bg-muted/60 md:block md:basis-1/2 md:border-l md:border-border/70">
          {visual}
        </div>
      </DialogContent>
    </Dialog>
  )
}
