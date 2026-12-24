/**
 * The Source Control panel's confirms (Orca's copy): discard or delete
 * changes, force push (with "Don't ask again") and amending a pushed commit.
 * Focus starts on the confirm button, as in Orca.
 */
import { Button } from '@/components/ui/button'
import { useRef, useState } from 'react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '../../components/ui/dialog'
import { Checkbox } from '../../components/ui/checkbox'
import { cn } from '../../lib/cn'

/** What a confirm says and does; `skip` adds a "Don't ask again" box with its label. */
export type Confirm = {
  title: string
  text: string
  detail?: string
  confirm: string
  cancel: string
  danger?: boolean
  /** Someone else asks: focus starts on Cancel, and the whole detail can be read. */
  careful?: boolean
  skip?: string
  /** What the cancel button does, when it is a choice of its own; closing does nothing. */
  onCancel?: () => void
  run: (skipNextTime: boolean) => void
}

/** Shows `confirm` while it is set; closing clears it through `onClose`. */
export function ConfirmDialog({
  confirm,
  onClose
}: {
  confirm: Confirm | null
  onClose: () => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [skip, setSkip] = useState(false)
  return (
    <Dialog open={confirm !== null} onOpenChange={(open) => !open && onClose()}>
      {confirm && (
        <DialogContent
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            ;(confirm.careful ? cancel : button).current?.focus()
          }}
        >
          <DialogTitle>{confirm.title}</DialogTitle>
          <DialogDescription>{confirm.text}</DialogDescription>
          {confirm.detail && (
            <code
              className={cn(
                'rounded-md bg-default px-2 py-1 font-mono text-[12px] text-muted-foreground',
                confirm.careful
                  ? 'max-h-48 overflow-y-auto break-all whitespace-pre-wrap select-text'
                  : 'truncate'
              )}
            >
              {confirm.detail}
            </code>
          )}
          {confirm.skip && (
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Checkbox checked={skip} onCheckedChange={(v) => setSkip(v === true)} />
              {confirm.skip}
            </label>
          )}
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button ref={cancel} variant="outline" size="sm" onClick={confirm.onCancel}>
                {confirm.cancel}
              </Button>
            </DialogClose>
            <Button
              ref={button}
              type="button"
              onClick={() => {
                onClose()
                confirm.run(skip)
              }}
              variant={confirm.danger ? 'destructive' : 'default'}
              size="sm"
            >
              {confirm.confirm}
            </Button>
          </div>
        </DialogContent>
      )}
    </Dialog>
  )
}
