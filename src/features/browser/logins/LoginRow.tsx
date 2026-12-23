/**
 * Saved logins in a Browser tab: the key in its bar, there only when the page's exact site has
 * some, and the row under it to pick the one to fill. Nothing fills by itself.
 */
import { KeyRoundIcon, XIcon } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { Button } from '../../../components/ui/button'
import { Tip } from '../../../components/ui/tooltip'
import { browserLoginFill, type ApiError } from '../../../lib/api'
import { cn } from '../../../lib/cn'
import { toastError } from '../../../lib/toast'
import { loadLogins, loginsFor, useLogins } from './store'

/** The page: its address and the profile it is signed in with. */
type Page = { url: string; profile: string }

/** The key that opens the row for the page at `url`; nothing when no login is saved for it. */
export function LoginKey({
  url,
  profile,
  on,
  onToggle
}: Page & { on: boolean; onToggle: () => void }) {
  const { t } = useTranslation()
  const some = useLogins((s) => loginsFor(s.list, url, profile).length > 0)
  const { origin } = new URL(url)
  // Again on each site: another device may have sent some.
  useEffect(() => void loadLogins().catch((e: ApiError) => toastError(e)), [origin])
  return (
    some && (
      <Tip label={t('browser.login.title')}>
        <button
          type="button"
          aria-label={t('browser.login.title')}
          aria-pressed={on}
          onClick={onToggle}
          className={cn(
            'grid h-6 w-6 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground',
            on && 'bg-default text-foreground'
          )}
        >
          <KeyRoundIcon aria-hidden size={14} />
        </button>
      </Tip>
    )
  )
}

/** The logins of the page in `tab`; a click fills one, and `onDone` closes the row. */
export function LoginRow({
  tab,
  url,
  profile,
  onDone
}: Page & { tab: string; onDone: () => void }) {
  const { t } = useTranslation()
  const logins = useLogins(useShallow((s) => loginsFor(s.list, url, profile)))

  /** Fills login `id`, and says what is left to do when it didn't all go in. */
  async function fill(id: string) {
    try {
      const filled = await browserLoginFill(tab, id)
      if (filled === 'all') {
        onDone()
      } else {
        toast.info(t(filled === 'username' ? 'browser.login.nameOnly' : 'browser.login.none'))
      }
    } catch (e) {
      toastError(e as ApiError)
    }
  }

  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-1 text-[12.5px] text-muted-foreground">
      <KeyRoundIcon aria-hidden size={13} className="flex-none" />
      <span className="flex-none">{t('browser.login.title')}</span>
      <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
        {logins.map((l) => (
          <Button
            key={l.id}
            size="xs"
            variant="secondary"
            className="max-w-60 flex-none"
            onClick={() => void fill(l.id)}
          >
            <span className="truncate">{l.username || t('browser.login.noName')}</span>
          </Button>
        ))}
      </div>
      <Button size="icon-xs" variant="ghost" aria-label={t('common.close')} onClick={onDone}>
        <XIcon aria-hidden />
      </Button>
    </div>
  )
}
