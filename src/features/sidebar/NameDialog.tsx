/**
 * A small dialog that asks for one name: renaming a chat, and creating or
 * renaming a sidebar section. Enter saves; an empty name is refused.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import { Input } from '../../components/ui/input'

/** Props: the title, the starting text, what saving does, and how to close. */
type Props = {
  title: string
  initial?: string
  /** Why the text can't be saved (shown on saving); null = it can. */
  check?: (name: string) => string | null
  onSave: (name: string) => void
  onClose: () => void
}

/** The dialog, open while mounted. */
export function NameDialog({ title, initial = '', check, onSave, onClose }: Props) {
  const { t } = useTranslation()
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    if (!name.trim()) {
      return
    }
    const wrong = check?.(name.trim()) ?? null
    if (wrong) {
      setError(wrong)
      return
    }
    onSave(name.trim())
    onClose()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{title}</DialogTitle>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            save()
          }}
          className="flex flex-col gap-3"
        >
          <Input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            aria-label={title}
            aria-invalid={error !== null}
            onFocus={(e) => e.target.select()}
          />
          {error && (
            <p role="alert" className="text-[13px] text-red">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!name.trim()}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
