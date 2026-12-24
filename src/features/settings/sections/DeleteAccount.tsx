/**
 * Settings → Sync and privacy → Delete account: a row with a destructive button and a
 * confirmation dialog (role alertdialog) that says what goes and what stays, and asks for the word `delete`
 * (a field error shows while something else is typed).
 * On success the sync store signs this computer out and the gate shows the
 * sign-in screen; on failure the dialog shows the error and nothing changes.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { ApiError } from '../../../lib/api'
import { useSync } from '../../../stores/sync'

/** The word the user types to enable the delete button (the same in every language). */
const WORD = 'delete'

/** The Delete account row and its confirmation dialog. */
export function DeleteAccount() {
  const { t } = useTranslation()
  const deleteAccount = useSync((s) => s.deleteAccount)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hintId = useId()
  // Invalid once something other than the word is typed: the field says why.
  const invalid = typed.trim() !== '' && !WORD.startsWith(typed.trim().toLowerCase())

  /** Opens or closes the dialog, clearing what was typed and any old error. */
  const toggle = (next: boolean) => {
    setOpen(next)
    setTyped('')
    setError(null)
  }

  /** Deletes the account; the dialog goes away with the signed-in UI on success. */
  const run = async () => {
    setBusy(true)
    setError(null)
    try {
      await deleteAccount()
    } catch (e) {
      const code = (e as Partial<ApiError>).code
      setError(t(`errors.${code ?? 'unknown'}`, { defaultValue: t('errors.unknown') }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-setting="deleteAccount" className="flex items-center justify-between gap-6 py-3.5">
      <div className="min-w-0">
        <div className="text-[14px]">{t('settings.deleteAccount.button')}</div>
        <p className="mt-0.5 text-[13.5px] text-muted-foreground">
          {t('settings.deleteAccount.body')}
        </p>
      </div>
      <Button type="button" size="sm" variant="destructive" onClick={() => toggle(true)}>
        {t('settings.deleteAccount.button')}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && toggle(o)}>
        <DialogContent
          role="alertdialog"
          aria-describedby={undefined}
          busy={busy}
          showCloseButton={false}
          className="w-[480px]"
        >
          <DialogHeader className="flex-row items-center gap-2">
            <TriangleAlertIcon aria-hidden className="size-5 flex-none text-destructive" />
            <DialogTitle className="text-[15px]">{t('settings.deleteAccount.title')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-[13.5px]">
            <div className="space-y-1.5 text-muted-foreground">
              <p>{t('settings.deleteAccount.goes')}</p>
              <p>{t('settings.deleteAccount.stays')}</p>
              <p className="font-medium text-foreground">
                {t('settings.deleteAccount.irreversible')}
              </p>
            </div>
            <div className="space-y-1">
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                aria-invalid={invalid || undefined}
                aria-describedby={invalid ? hintId : undefined}
                aria-label={t('settings.deleteAccount.hint')}
                placeholder={t('settings.deleteAccount.hint')}
                autoComplete="off"
              />
              {invalid && (
                <p id={hintId} className="text-xs text-destructive">
                  {t('settings.deleteAccount.hint')}
                </p>
              )}
            </div>
            {error && (
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => toggle(false)}>
              {t('settings.deleteAccount.cancel')}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy || typed.trim().toLowerCase() !== WORD}
              onClick={() => void run()}
            >
              {t('settings.deleteAccount.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
