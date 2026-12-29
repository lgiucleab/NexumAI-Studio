/**
 * Settings → Browser and passwords (Phase 4 §6.6): the profiles and their cookies, the search engine, when
 * pages out of view are freed, and where clicked links open. Builds that include Chromium also
 * choose the engine here (spec step 2.22).
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { setBrowserEngine, useBrowserEnginePref, useHasChromium } from '../../../lib/browserEngine'
import {
  FREE_AFTER,
  LINK_PLACES,
  SEARCH,
  setBrowserPrefs,
  useBrowserPrefs,
  type BrowserPrefs
} from '../../../lib/browserPrefs'
import { isMac } from '../../../lib/platform'
import type { ApiError, BrowserProfile } from '../../../lib/api'
import { timeAgo } from '../../../lib/format'
import { toastError } from '../../../lib/toast'
import { usePolicy } from '../../../lib/policy'
import { ImportDialog } from '../../browser/ImportDialog'
import { LockedRow } from '../LockedRow'
import { MAX_HIDDEN } from '../../browser/pages'
import {
  addProfile,
  clearProfile,
  DEFAULT_PROFILE,
  importCookies,
  loadProfiles,
  profileName,
  profileOf,
  removeProfile,
  useProfiles
} from '../../browser/profiles'
import { NameDialog } from '../../sidebar/NameDialog'
import { AskDialog, type Ask } from '../AskDialog'
import { FoldRow, MoreOptions, ROWS, Segmented, SettingRow } from '../rows'
import { PasswordsSection } from './Passwords'

/** What each place links open in is called. */
const LINK_LABEL = {
  ask: 'settings.browser.linkAsk',
  builtin: 'settings.browser.linkBuiltin',
  system: 'settings.browser.linkSystem'
} as const

/** The Browser section. */
export function BrowserSection() {
  const { t } = useTranslation()
  const prefs = useBrowserPrefs()
  const list = useProfiles((s) => s.list)
  const [adding, setAdding] = useState(false)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [importing, setImporting] = useState<BrowserProfile | null>(null)
  const noImport = usePolicy((p) => p.denied.includes('cookieImport'))
  const chromium = useHasChromium()
  useEffect(() => void loadProfiles(), [])
  const picked = profileOf(list, prefs.profile)

  /** A setting picked from a short list. */
  const choice = <K extends 'search' | 'freeAfter' | 'links'>(
    key: K,
    label: string,
    options: readonly (readonly [BrowserPrefs[K], string])[]
  ) => (
    <Select
      value={String(prefs[key])}
      onValueChange={(v) => {
        const option = options.find(([o]) => String(o) === v)
        if (option) {
          setBrowserPrefs({ [key]: option[0] })
        }
      }}
    >
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([value, text]) => (
          <SelectItem key={value} value={String(value)}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )

  return (
    <>
      <div className={ROWS}>
        <SettingRow id="search" title={t('settings.browser.search')}>
          {choice(
            'search',
            t('settings.browser.search'),
            (Object.keys(SEARCH) as BrowserPrefs['search'][]).map(
              (s) => [s, SEARCH[s].name] as const
            )
          )}
        </SettingRow>
        <SettingRow
          id="links"
          title={t('settings.browser.links')}
          description={t('settings.browser.linksBody', { keys: isMac ? '⇧⌘' : 'Ctrl+Shift' })}
        >
          {choice(
            'links',
            t('settings.browser.links'),
            LINK_PLACES.map((p) => [p, t(LINK_LABEL[p])] as const)
          )}
        </SettingRow>
        <FoldRow
          title={t('settings.passwords.saved')}
          description={t('settings.passwords.savedBody')}
          holds={['saved', 'offer', 'sync', 'all']}
        >
          <PasswordsSection />
        </FoldRow>
      </div>
      <MoreOptions>
        <div data-setting="profiles" className="pb-3.5">
          <SettingRow
            title={t('settings.browser.profiles')}
            description={t('settings.browser.profilesBody')}
          >
            <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
              {t('settings.browser.addProfile')}
            </Button>
          </SettingRow>
          <RadioGroup
            aria-label={t('settings.browser.profiles')}
            value={picked?.id ?? DEFAULT_PROFILE}
            onValueChange={(profile) => setBrowserPrefs({ profile })}
          >
            {list.map((p) => {
              const name = profileName(t, p)
              return (
                <div key={p.id} className="flex min-h-11 items-center gap-2.5">
                  <RadioGroupItem value={p.id} aria-label={name} />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate">{name}</span>
                    <span className="block truncate text-settings-detail text-muted-foreground">
                      <Imported profile={p} />
                    </span>
                  </span>
                  <ImportButtons profile={p} name={name} onImport={() => setImporting(p)} />
                  {p.id !== DEFAULT_PROFILE && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t('settings.browser.removeProfile', { name })}
                      onClick={() =>
                        setAsk({
                          title: t('settings.browser.removeTitle', { name }),
                          body: t('settings.browser.removeBody'),
                          yes: t('common.remove'),
                          run: () => removeProfile(p.id)
                        })
                      }
                    >
                      {t('common.remove')}
                    </Button>
                  )}
                </div>
              )
            })}
          </RadioGroup>
        </div>
        {noImport && <LockedRow title={t('browser.import.menu')} />}
        <SettingRow
          id="clear"
          title={t('settings.browser.clear')}
          description={t('settings.browser.clearBody', { name: profileName(t, picked) })}
        >
          <Button
            size="sm"
            variant="secondary"
            disabled={!picked}
            onClick={() =>
              picked &&
              setAsk({
                title: t('settings.browser.clearTitle', { name: profileName(t, picked) }),
                body: t('settings.browser.clearBody', { name: profileName(t, picked) }),
                yes: t('settings.browser.clearNow'),
                run: () => clearProfile(picked.id)
              })
            }
          >
            {t('settings.browser.clearButton')}
          </Button>
        </SettingRow>
        <SettingRow
          id="free"
          title={t('settings.browser.free')}
          description={t('settings.browser.freeBody', { n: MAX_HIDDEN })}
        >
          {choice(
            'freeAfter',
            t('settings.browser.free'),
            FREE_AFTER.map(
              (n) =>
                [
                  n,
                  n ? t('settings.browser.freeAfter', { n }) : t('settings.browser.freeNever')
                ] as const
            )
          )}
        </SettingRow>
        {chromium && <EngineRow />}
      </MoreOptions>
      {adding && (
        <NameDialog
          title={t('settings.browser.addProfile')}
          onSave={(name) => void addProfile(name)}
          onClose={() => setAdding(false)}
        />
      )}
      {importing && <ImportDialog profile={importing} onClose={() => setImporting(null)} />}
      {ask && <AskDialog ask={ask} onClose={() => setAsk(null)} />}
    </>
  )
}

/** What was last imported into `profile`. */
function Imported({ profile }: { profile: BrowserProfile }) {
  const { t } = useTranslation()
  const last = profile.imported
  return last
    ? t('settings.browser.imported', {
        from: last.chrome === null ? last.name : t('browser.import.chrome', { name: last.name }),
        n: last.sites.length,
        when: timeAgo(last.at, undefined, 'long')
      })
    : t('settings.browser.notImported')
}

/** Import, and Refresh: the same sites again from the same Chrome profile. */
function ImportButtons(props: { profile: BrowserProfile; name: string; onImport: () => void }) {
  const { t } = useTranslation()
  const off = usePolicy((p) => p.denied.includes('cookieImport'))
  const { profile, name } = props
  const [busy, setBusy] = useState(false)
  const last = profile.imported
  const dir = last?.chrome
  if (off) {
    return null
  }
  return (
    <>
      {last && dir && (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          aria-label={t('settings.browser.refreshOf', { name })}
          onClick={() => {
            setBusy(true)
            void importCookies(profile.id, { kind: 'chrome', dir }, last.sites)
              .catch((e: ApiError) => toastError(e))
              .finally(() => setBusy(false))
          }}
        >
          {t('settings.browser.refresh')}
        </Button>
      )}
      <Button
        size="sm"
        variant="secondary"
        aria-label={t('settings.browser.importInto', { name })}
        onClick={props.onImport}
      >
        {t('settings.browser.import')}
      </Button>
    </>
  )
}

/** Which engine draws the pages. */
function EngineRow() {
  const { t } = useTranslation()
  const engine = useBrowserEnginePref()
  return (
    <SettingRow
      id="engine"
      title={t('settings.browser.engine')}
      description={
        <>
          {t('settings.browser.engineBody')}
          {engine === 'chromium' && (
            <span className="mt-1 block text-warning">{t('settings.browser.beta')}</span>
          )}
        </>
      }
    >
      <Segmented
        label={t('settings.browser.engine')}
        value={engine}
        options={[
          { value: 'system', label: t('settings.browser.system') },
          { value: 'chromium', label: t('settings.browser.chromium') }
        ]}
        onChange={setBrowserEngine}
      />
    </SettingRow>
  )
}
