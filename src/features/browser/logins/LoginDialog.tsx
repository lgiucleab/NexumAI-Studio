/** The dialog of Settings → Browser and passwords that adds a login or changes one. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '../../../components/ui/select'
import { browserLoginSave, type ApiError, type BrowserLogin } from '../../../lib/api'
import { useBrowserPrefs } from '../../../lib/browserPrefs'
import { errorText } from '../../../lib/toast'
import { DEFAULT_PROFILE, profileName, profileOf, useProfiles } from '../profiles'
import { PasswordField } from './PasswordField'

/** Changes `login`, or adds one when there is none; `onSaved` runs once it is stored. */
export function LoginDialog(props: {
  login?: BrowserLogin
  onSaved: () => void
  onClose: () => void
}) {
  const { login, onSaved, onClose } = props
  const { t } = useTranslation()
  const profiles = useProfiles((s) => s.list)
  const preferred = useBrowserPrefs((s) => profileOf(profiles, s.profile)?.id ?? DEFAULT_PROFILE)
  const [url, setUrl] = useState(login?.origin ?? '')
  const [username, setUsername] = useState(login?.username ?? '')
  const [password, setPassword] = useState('')
  const [profile, setProfile] = useState(login?.profile ?? preferred)
  const [error, setError] = useState<string | null>(null)
  const hint = useId()

  /** Saves it, or says why it can't be. */
  async function save() {
    try {
      const id = login?.id ?? null
      await browserLoginSave({ id, profile, url, username, password: password || null })
      onSaved()
      onClose()
    } catch (e) {
      setError(errorText(e as ApiError))
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined} className="sm:max-w-md">
        <DialogTitle>
          {t(login ? 'settings.passwords.editTitle' : 'settings.passwords.addTitle')}
        </DialogTitle>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Input
            autoFocus
            aria-label={t('settings.passwords.site')}
            placeholder={t('settings.passwords.site')}
            spellCheck={false}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Input
            aria-label={t('browser.login.username')}
            placeholder={t('browser.login.username')}
            autoComplete="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <PasswordField
            value={password}
            onChange={setPassword}
            describedBy={login ? hint : undefined}
          />
          {login && (
            <p id={hint} className="-mt-1.5 text-[13px] text-muted-foreground">
              {t('settings.passwords.keep')}
            </p>
          )}
          {!login && profiles.length > 1 && (
            <Select value={profile} onValueChange={setProfile}>
              <SelectTrigger size="sm" aria-label={t('browser.profile.title')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {profiles.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {profileName(t, p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {error && (
            <p role="alert" className="text-[13px] text-red">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" size="sm" variant="ghost" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={!url.trim() || (!login && !password)}>
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
