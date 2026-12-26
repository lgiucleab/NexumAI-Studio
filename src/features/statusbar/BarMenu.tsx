/**
 * The status bar's right-click menu (Orca's `StatusBarVisibilityMenu`): a
 * checkbox per item, opened where the pointer is. Usage items list only the
 * CLIs that have an account. Keep-awake and the pet are not in it (as Orca).
 * Portions ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */
import { Activity, Cloud, Plug } from 'lucide-react'
import type { TFunction } from 'i18next'
import type { ClientKind } from '../../lib/api'
import { useTranslation } from 'react-i18next'
import { ClientBadge } from '../../components/ClientBadge'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { useApp } from '../../stores/app'
import { BAR_ITEMS, toggleItem, useBar, type BarItem } from './prefs'

/** Where the menu opens, relative to the bar; null = closed. */
export type MenuPoint = { x: number; y: number } | null

/** Items worth offering: usage only for CLIs that have an account. */
export function useOfferedItems(): BarItem[] {
  const accounts = useApp((s) => s.accounts)
  return BAR_ITEMS.filter(
    (id) =>
      id === 'resources' || id === 'ports' || id === 'sync' || accounts.some((a) => a.client === id)
  )
}

/** An item's icon. */
export function ItemIcon({ id }: { id: BarItem }) {
  if (id === 'resources') {
    return <Activity className="size-3.5" />
  }
  if (id === 'ports') {
    return <Plug className="size-3.5" />
  }
  return id === 'sync' ? <Cloud className="size-3.5" /> : <ClientBadge client={id} size={14} />
}

/** An item's name: "Claude Usage", "Resources", "Ports", "Sync". */
export function itemLabel(id: BarItem, t: TFunction): string {
  if (id === 'resources') {
    return t('statusBar.resources.title')
  }
  if (id === 'ports') {
    return t('statusBar.item.ports')
  }
  return id === 'sync'
    ? t('statusBar.item.sync')
    : t('statusBar.item.usage', { name: t(`clients.${id as ClientKind}`) })
}

/** The menu, anchored at `point` by a 1 px invisible trigger. */
export function BarMenu({ point, onClose }: { point: MenuPoint; onClose: () => void }) {
  const { t } = useTranslation()
  const items = useBar((s) => s.items)
  const offered = useOfferedItems()
  return (
    <DropdownMenu modal={false} open={point !== null} onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger
        aria-hidden
        tabIndex={-1}
        className="pointer-events-none absolute size-px opacity-0"
        style={{ left: point?.x ?? 0, top: point?.y ?? 0 }}
      />
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={0}
        className="w-fit min-w-0"
        data-bar-exempt
      >
        {offered.map((id) => (
          <DropdownMenuCheckboxItem
            key={id}
            checked={items.includes(id)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => toggleItem(id)}
            className="gap-2"
          >
            <ItemIcon id={id} />
            {itemLabel(id, t)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
