/**
 * Settings → Passwords (Phase 4 §6.6.8): the logins saved for the Browser's pages, CSV files in
 * and out, whether to offer saving, and whether they go to the user's other devices. The list
 * never holds a password: one is read only to be copied.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import {
  browserLoginPassword,
  browserLoginSettings,
  browserLoginsExport,
  browserLoginsImport,
  browserLoginsOffer,
  browserLoginsRemove,
  browserLoginsSync,
  type ApiError,
  type BrowserLogin,
  type LoginSettings
} from '../../../lib/api'
import { useBrowserPrefs } from '../../../lib/browserPrefs'
import { copyText, toastError } from '../../../lib/toast'
import { useSync } from '../../../stores/sync'
import { LoginDialog } from '../../browser/logins/LoginDialog'
import { loadLogins, siteName, useLogins } from '../../browser/logins/store'
import {
  DEFAULT_PROFILE,
  loadProfiles,
  profileName,
  profileOf,
  useProfiles
} from '../../browser/profiles'
import { AskDialog, type Ask } from '../AskDialog'
import { ROWS, SettingRow } from '../rows'

/** Between a login's site, name and profile: punctuation, not a string. */
const DOT = ' · '
/** The most logins listed at once, and how many make a search worth its place. */
const SHOWN = 100
const SEARCHED = 8

/** The Passwords section. */
export function PasswordsSection() {
  const { t } = useTranslation()
  const list = useLogins((s) => s.list)
  const profiles = useProfiles((s) => s.list)
  const preferred = useBrowserPrefs((s) => profileOf(profiles, s.profile)?.id ?? DEFAULT_PROFILE)
  const syncReady = useSync((s) => !!s.status?.enabled && !!s.status.deviceReady)
  const [settings, setSettings] = useState<LoginSettings | null>(null)
  const [query, setQuery] = useState('')
  /** The login being changed, or `new`. */
  const [editing, setEditing] = useState<BrowserLogin | 'new' | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  /** Runs `call`, then reads everything again; a failure reaches the error bar. */
  const act = useCallback(async (call?: () => Promise<unknown>) => {
    try {
      await call?.()
      setSettings(await browserLoginSettings())
      await loadLogins()
    } catch (e) {
      toastError(e as ApiError)
    }
  }, [])
  useEffect(() => {
    void loadProfiles()
    void act()
  }, [act])

  const q = query.trim().toLowerCase()
  const found = list.filter((l) => (l.origin + DOT + l.username).toLowerCase().includes(q))

  /** Reads a CSV file the user picks, and says what came of it. */
  const importFile = async () => {
    const done = await browserLoginsImport(preferred)
    if (done) {
      const { duplicates: same, conflicts: other, invalid: bad } = done
      toast.success(t('settings.passwords.imported', { n: done.imported }), {
        description:
          same + other + bad > 0 ? t('settings.passwords.skipped', { same, other, bad }) : undefined
      })
    }
  }

  /** Asks before deleting `ids`. */
  const askDelete = (title: string, ids: string[]) =>
    setAsk({
      title,
      body: t(settings?.sync ? 'settings.passwords.deleteSynced' : 'settings.passwords.deleteBody'),
      yes: t('common.delete'),
      run: () => act(() => browserLoginsRemove(ids))
    })

  /** One login. */
  const row = (login: BrowserLogin) => {
    const site = siteName(login.origin)
    const username = login.username || t('browser.login.noName')
    const name = site + DOT + username
    const profile = profileOf(profiles, login.profile)
    /** One of its buttons, named for the login too. */
    const button = (text: string, label: string, onClick: () => void) => (
      <Button size="sm" variant="ghost" aria-label={label} onClick={onClick}>
        {text}
      </Button>
    )
    return (
      <li key={login.id} className="flex min-h-11 items-center gap-1">
        <span className="min-w-0 flex-1 text-sm">
          <span className="block truncate">{site}</span>
          <span className="block truncate text-settings-detail text-muted-foreground">
            {username}
            {login.profile !== DEFAULT_PROFILE &&
              DOT + t('browser.login.inProfile', { name: profileName(t, profile) })}
          </span>
        </span>
        {button(
          t('settings.passwords.copy'),
          t('settings.passwords.copyOf', { name }),
          () => void act(async () => copyText(await browserLoginPassword(login.id)))
        )}
        {button(t('settings.passwords.edit'), t('settings.passwords.editOf', { name }), () =>
          setEditing(login)
        )}
        {button(t('common.delete'), t('settings.passwords.deleteOf', { name }), () =>
          askDelete(t('settings.passwords.deleteTitle', { name }), [login.id])
        )}
      </li>
    )
  }

  return (
    <div className={ROWS}>
      <div data-setting="saved" className="pb-3.5">
        <SettingRow
          title={t('settings.passwords.saved')}
          description={t('settings.passwords.savedBody')}
        >
          <Button size="sm" variant="secondary" onClick={() => setEditing('new')}>
            {t('settings.passwords.add')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void act(importFile)}>
            {t('settings.passwords.import')}
          </Button>
        </SettingRow>
        {list.length > SEARCHED && (
          <Input
            type="search"
            aria-label={t('settings.passwords.search')}
            placeholder={t('settings.passwords.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="mb-2"
          />
        )}
        <ul aria-label={t('settings.passwords.saved')}>{found.slice(0, SHOWN).map(row)}</ul>
        {found.length > SHOWN && (
          <p className="text-settings-detail text-muted-foreground">
            {t('browser.import.more', { n: found.length - SHOWN })}
          </p>
        )}
        {settings && list.length === 0 && (
          <p className="text-settings-detail text-muted-foreground">
            {t('settings.passwords.empty')}
          </p>
        )}
      </div>
      <SettingRow
        id="offer"
        title={t('settings.passwords.offer')}
        description={
          <>
            {t('settings.passwords.offerBody')}
            {!!settings?.never.length && (
              <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {t('settings.passwords.neverOn')}
                {settings.never.map((site) => (
                  <button
                    key={site}
                    type="button"
                    aria-label={t('settings.passwords.askAgain', { site: siteName(site) })}
                    onClick={() => void act(() => browserLoginsOffer(site, true))}
                    className="flex items-center gap-1 rounded-md bg-default px-1.5 py-0.5 text-[12px] hover:text-foreground"
                  >
                    {siteName(site)}
                    <XIcon aria-hidden size={11} />
                  </button>
                ))}
              </span>
            )}
          </>
        }
      >
        <Switch
          aria-label={t('settings.passwords.offer')}
          disabled={!settings}
          checked={settings?.offer ?? false}
          onCheckedChange={(on) => void act(() => browserLoginsOffer(null, on))}
        />
      </SettingRow>
      <SettingRow
        id="sync"
        title={t('settings.passwords.sync')}
        description={
          <>
            {t('settings.passwords.syncBody')}
            {!syncReady && <span className="mt-1 block">{t('market.syncOff')}</span>}
          </>
        }
      >
        <Switch
          aria-label={t('settings.passwords.sync')}
          // On stays possible to turn off, whatever became of sync.
          disabled={!settings || (!syncReady && !settings.sync)}
          checked={settings?.sync ?? false}
          onCheckedChange={(on) => void act(() => browserLoginsSync(on))}
        />
      </SettingRow>
      <SettingRow
        id="all"
        title={t('settings.passwords.all')}
        description={t('settings.passwords.allBody')}
      >
        <Button
          size="sm"
          variant="secondary"
          disabled={list.length === 0}
          onClick={() =>
            void act(async () => {
              if (await browserLoginsExport()) {
                toast.success(t('settings.passwords.exported'))
              }
            })
          }
        >
          {t('settings.passwords.export')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={list.length === 0}
          onClick={() =>
            askDelete(
              t('settings.passwords.deleteAllTitle'),
              list.map((l) => l.id)
            )
          }
        >
          {t('settings.passwords.deleteAll')}
        </Button>
      </SettingRow>
      {editing && (
        <LoginDialog
          login={editing === 'new' ? undefined : editing}
          onSaved={() => void act()}
          onClose={() => setEditing(null)}
        />
      )}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </div>
  )
}
