/** The question after a login worked in a page: save it? */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field } from '../../../components/Field'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '../../../components/ui/dialog'
import { Input } from '../../../components/ui/input'
import {
  browserLoginAnswer,
  browserLoginOffered,
  type ApiError,
  type LoginAnswer,
  type LoginOffer
} from '../../../lib/api'
import { toastError } from '../../../lib/toast'
import { useApp } from '../../../stores/app'
import { profileName, profileOf, useProfiles } from '../profiles'
import { PasswordField } from './PasswordField'
import { dropOffer, loadLogins, siteName, useLogins } from './store'

/** Between the site and the profile: punctuation, not a string. */
const DOT = ' · '
/** Stands for a password the interface doesn't have. */
const HIDDEN = '••••••••••'

/** The question of tab `tab`, if it has one; it waits while another screen covers the tab. */
export function SaveLogin({ tab }: { tab: string }) {
  const offer = useLogins((s) => s.offers[tab])
  const here = useApp((s) => s.screen === 'work')
  return here && offer && <Ask key={offer.origin + offer.username} offer={offer} />
}

/** The dialog about `offer`. */
function Ask({ offer }: { offer: LoginOffer }) {
  const { t } = useTranslation()
  const profile = useProfiles((s) => profileOf(s.list, offer.profile))
  const [username, setUsername] = useState(offer.username)
  const [password, setPassword] = useState(HIDDEN)
  const id = useId()

  /** Sends the user's answer; the question goes once it is done. */
  async function answer(what: LoginAnswer) {
    try {
      await browserLoginAnswer(offer.tab, what)
      dropOffer(offer.tab)
      if (what.kind === 'save') {
        await loadLogins()
      }
    } catch (e) {
      toastError(e as ApiError)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && void answer({ kind: 'notNow' })}>
      <DialogContent aria-describedby={undefined} showCloseButton={false} className="sm:max-w-sm">
        <DialogTitle>{t(offer.update ? 'browser.login.update' : 'browser.login.save')}</DialogTitle>
        <p className="-mt-2 truncate text-[13px] text-muted-foreground">
          {siteName(offer.origin)}
          {DOT + t('browser.login.inProfile', { name: profileName(t, profile) })}
        </p>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void answer({ kind: 'save', username })
          }}
        >
          <Field label={t('browser.login.username')} htmlFor={id}>
            <Input
              id={id}
              autoComplete="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
          <PasswordField
            value={password}
            onShow={() =>
              browserLoginOffered(offer.tab).then(setPassword, (e: ApiError) => toastError(e))
            }
          />
          <DialogFooter>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="sm:mr-auto"
              onClick={() => void answer({ kind: 'never' })}
            >
              {t('browser.login.never')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void answer({ kind: 'notNow' })}
            >
              {t('browser.login.notNow')}
            </Button>
            <Button type="submit" size="sm">
              {t('common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
