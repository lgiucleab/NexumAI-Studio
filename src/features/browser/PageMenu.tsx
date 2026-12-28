/**
 * The ⋯ menu of a browser tab: what can be done with its page.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { EllipsisIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { openLink, type ApiError, type BrowserKey } from '../../lib/api'
import { accelText, keysOf, useKeys } from '../../lib/keyboard/shortcuts'
import { toastError } from '../../lib/toast'
import { useSettings } from '../../stores/settings'
import { usePolicy } from '../../lib/policy'
import { ImportDialog } from './ImportDialog'
import { resizePage, runPageKey } from './pages'
import { usePages } from './pageState'
import { loadProfiles, profileName, profileOf, useProfiles } from './profiles'
import { DEVICE_NAMES, SIZES } from './sizes'

/** The items that have a shortcut. */
const IDS = { find: 'find', hard_reload: 'hardReload', devtools: 'devtools' } as const

/**
 * The menu of tab `tab`, whose page is at `url` (null: no page, nothing to do); `onCustomSize`
 * opens the row where a size is typed, `onProfile` moves the tab to another profile.
 */
export function PageMenu(props: {
  tab: string
  url: string | null
  profile: string | undefined
  onProfile: (id: string) => void
  onCustomSize: () => void
}) {
  const { tab, url, onProfile, onCustomSize } = props
  const { t } = useTranslation()
  const zoom = usePages((p) => p.zoom[tab] ?? 100)
  const size = usePages((p) => p.size[tab])
  const profiles = useProfiles((s) => s.list)
  const profile = profileOf(profiles, props.profile)
  const [importing, setImporting] = useState(false)
  const noImport = usePolicy((p) => p.denied.includes('cookieImport'))
  /** Set by an item that opens a field: the closing menu must not pull the focus back. */
  const toField = useRef(false)

  const changed = useKeys((s) => s.changed)
  /** An item that does what its shortcut does. */
  const item = (key: keyof typeof IDS, label: string) => {
    const keys = keysOf(IDS[key], changed)
    return (
      <DropdownMenuItem
        onSelect={() => {
          toField.current = key === 'find'
          runPageKey(tab, key)
        }}
      >
        {label}
        {keys && <DropdownMenuShortcut>{accelText(keys)}</DropdownMenuShortcut>}
      </DropdownMenuItem>
    )
  }
  /** A zoom step: the menu stays open for the next one. */
  const step = (key: BrowserKey, label: string, Icon: typeof PlusIcon) => (
    <DropdownMenuItem
      aria-label={label}
      className="px-1.5"
      onSelect={(e) => {
        e.preventDefault()
        runPageKey(tab, key)
      }}
    >
      <Icon />
    </DropdownMenuItem>
  )

  const menu = (
    <DropdownMenu onOpenChange={(open) => open && void loadProfiles()}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('browser.menu')}
          disabled={!url}
          className="grid h-6 w-6 flex-none place-items-center rounded-md text-muted-foreground hover:bg-default hover:text-foreground disabled:opacity-40"
        >
          <EllipsisIcon aria-hidden size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-60"
        onCloseAutoFocus={(e) => {
          if (toField.current) {
            e.preventDefault()
          }
          toField.current = false
        }}
      >
        {item('find', t('browser.find'))}
        <div className="flex items-center gap-1 pl-2 text-[13px]">
          <span className="flex-1">{t('browser.zoom')}</span>
          {step('zoom_out', t('settings.uiZoom.zoomOut'), MinusIcon)}
          <span className="w-10 text-center tabular-nums">
            {t('settings.uiZoom.percent', { pct: zoom })}
          </span>
          {step('zoom_in', t('settings.uiZoom.zoomIn'), PlusIcon)}
        </div>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t('browser.size.title')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={size?.id ?? 'default'}
              onValueChange={(id) => resizePage(tab, SIZES.find((s) => s.id === id) ?? null)}
            >
              <DropdownMenuRadioItem value="default">
                {t('browser.size.default')}
              </DropdownMenuRadioItem>
              {SIZES.map((s) => (
                <DropdownMenuRadioItem key={s.id} value={s.id}>
                  {t('browser.size.label', {
                    name: s.device ? DEVICE_NAMES[s.device] : t('browser.size.laptop'),
                    width: s.width,
                    height: s.height
                  })}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                toField.current = true
                onCustomSize()
              }}
            >
              {t('browser.size.custom')}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {item('hard_reload', t('browser.hardReload'))}
        <DropdownMenuSeparator />
        {item('devtools', t('browser.devtools'))}
        <DropdownMenuItem
          onSelect={() => url && openLink(url).catch((e: ApiError) => toastError(e))}
        >
          {t('browser.openExternal')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {t('browser.profile.title')}
            <span className="ml-auto max-w-28 truncate pl-3 text-muted-foreground">
              {profileName(t, profile)}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value={profile?.id} onValueChange={onProfile}>
              {profiles.map((p) => (
                <DropdownMenuRadioItem key={p.id} value={p.id}>
                  {profileName(t, p)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem
          disabled={noImport}
          onSelect={() => {
            toField.current = true
            setImporting(true)
          }}
        >
          {t('browser.import.menu')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => useSettings.getState().show('browser')}>
          {t('browser.settings')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return (
    <>
      {menu}
      {importing && profile && (
        <ImportDialog profile={profile} onClose={() => setImporting(false)} />
      )}
    </>
  )
}
