/**
 * Settings → General: the user's name, alias and photo, and the avatar that draws them (also used
 * at the bottom of the rail). The photo is the sign-in picture until the user chooses their own.
 */
import { UserIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import * as api from '../../../lib/api'
import type { ApiError, Profile } from '../../../lib/api'
import { useSettings } from '../../../stores/settings'
import { SettingRow } from '../rows'
import { toAvatarPng } from '../avatar'

/** Up to two capital letters: first and last word of the name, else the email's first letter. */
export function initials(name: string | null, email: string | null): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  // Spread, not index, so a letter outside the BMP stays whole.
  const first = (w = '') => [...w][0] ?? ''
  if (words.length > 0) {
    return (first(words[0]) + (words.length > 1 ? first(words.at(-1)) : '')).toUpperCase()
  }
  return email ? first(email).toUpperCase() : ''
}

/** The user's photo, else their initials, else a person glyph. */
export function UserAvatar({
  profile,
  className
}: {
  profile: Profile | null
  className?: string
}) {
  const letters = initials(profile?.name ?? null, profile?.email ?? null)
  return (
    <Avatar className={className}>
      {profile?.photo && <AvatarImage src={profile.photo} alt="" />}
      <AvatarFallback className="text-[12px] font-medium">
        {letters || <UserIcon aria-hidden className="size-[55%]" />}
      </AvatarFallback>
    </Avatar>
  )
}

/** The photo: choose one, or go back to the sign-in's. */
export function PhotoRow() {
  const { t } = useTranslation()
  const profile = useSettings((s) => s.profile)
  const loadProfile = useSettings((s) => s.loadProfile)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)

  /** Runs a photo change, then reads the profile again. */
  const change = async (f: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await f()
      await loadProfile()
    } catch (e) {
      const code = (e as Partial<ApiError>).code
      // A file the webview cannot decode fails before the backend sees it.
      setError(
        t(`errors.${code ?? 'profile.invalid_photo'}`, {
          defaultValue: t('errors.profile.invalid_photo')
        })
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingRow
      id="photo"
      title={t('settings.profile.photo')}
      description={
        error ? (
          <span role="alert" className="text-red">
            {error}
          </span>
        ) : (
          profile?.source === 'sync' && t('settings.profile.fromSignIn')
        )
      }
    >
      <UserAvatar profile={profile} className="size-8" />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => picker.current?.click()}
      >
        {t('settings.profile.choosePhoto')}
      </Button>
      {profile?.source === 'own' && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void change(api.profileClearPhoto)}
        >
          {t('settings.profile.removePhoto')}
        </Button>
      )}
      <input
        ref={picker}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) {
            void change(async () => api.profileSetPhoto(await toAvatarPng(file)))
          }
        }}
      />
    </SettingRow>
  )
}

/** The name or the alias. */
export function NameRow({ field }: { field: 'name' | 'alias' }) {
  const { t } = useTranslation()
  const profile = useSettings((s) => s.profile)
  const value = profile?.[field] ?? ''
  let hint = null
  if (field === 'alias') {
    hint = t('settings.profile.aliasHint')
  } else if (profile?.needsSignInAgain) {
    hint = (
      <Button
        type="button"
        variant="link"
        className="h-auto p-0"
        onClick={() => useSettings.getState().show('sync')}
      >
        {t('settings.profile.signInAgain')}
      </Button>
    )
  } else if (profile && !profile.name && !profile.email) {
    hint = t('settings.profile.signedOut')
  }
  const id = useId()
  return (
    <SettingRow
      id={field === 'name' ? 'fullName' : 'alias'}
      title={
        <label htmlFor={id}>
          {t(`settings.profile.${field === 'name' ? 'fullName' : 'alias'}`)}
        </label>
      }
      description={hint}
    >
      {profile && <NameField key={value} id={id} field={field} value={value} />}
    </SettingRow>
  )
}

/** Its box, saved when it loses focus with a changed value. */
function NameField(p: { id: string; field: 'name' | 'alias'; value: string }) {
  const [text, setText] = useState(p.value)
  const save = () => {
    if (text.trim() === p.value) {
      return
    }
    // The other one goes along as it is now.
    const now = { ...useSettings.getState().profile, [p.field]: text }
    void api
      .profileSetNames(now.name ?? '', now.alias ?? '')
      .then(useSettings.getState().loadProfile, () => {})
  }
  return (
    <Input
      id={p.id}
      className="w-[220px] max-w-full"
      value={text}
      maxLength={80}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
    />
  )
}
