/**
 * The ⋯ menu of a browser tab: what can be done with its page.
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { EllipsisIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { openLink, type ApiError, type BrowserKey } from '../../lib/api'
import { isMac } from '../../lib/platform'
import { toastError } from '../../lib/toast'
import { accelText } from '../appmenu/model'
import { ACCEL } from './keys'
import { runPageKey, usePages } from './pages'

/** The menu of tab `tab`, whose page is at `url` (null: no page, nothing to do). */
export function PageMenu({ tab, url }: { tab: string; url: string | null }) {
  const { t } = useTranslation()
  const zoom = usePages((p) => p.zoom[tab] ?? 100)

  /** An item that does what its shortcut does. */
  const item = (key: keyof typeof ACCEL, label: string) => (
    <DropdownMenuItem onSelect={() => runPageKey(tab, key)}>
      {label}
      <DropdownMenuShortcut>{accelText(ACCEL[key], isMac)}</DropdownMenuShortcut>
    </DropdownMenuItem>
  )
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

  return (
    <DropdownMenu>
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
        // Find takes the focus into its field; the menu must not pull it back.
        onCloseAutoFocus={(e) => usePages.getState().finding[tab] && e.preventDefault()}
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
        {item('hard_reload', t('browser.hardReload'))}
        <DropdownMenuSeparator />
        {item('devtools', t('browser.devtools'))}
        <DropdownMenuItem
          onSelect={() => url && openLink(url).catch((e: ApiError) => toastError(e))}
        >
          {t('browser.openExternal')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
