/**
 * The ≡ button at the title bar's left on Windows and Linux: the app menu
 * (File, Edit, View, Window, Help) drawn in the page, since the window has no
 * system title bar to hold a menu bar. Same tree as the macOS menu bar.
 */
import { MenuIcon } from 'lucide-react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '../../components/ui/dropdown-menu'
import { Tip } from '../../components/ui/tooltip'
import type { MenuNode } from '../../lib/api'
import { accelText, useKeys } from '../../lib/keyboard/shortcuts'
import { useBar } from '../statusbar/prefs'
import { runMenuAction, runNative } from './actions'
import { buildMenu } from './model'

/** The button and its menus. */
export function AppMenuButton() {
  const { t } = useTranslation()
  const statusBar = useBar((s) => s.visible)
  // The field that had focus before the menu opened: Edit's items act on it.
  const target = useRef<Element | null>(null)
  const menu = buildMenu(t, { mac: false, statusBar }, useKeys())
  /** One entry, recursively. */
  const node = (n: MenuNode, key: number) => {
    switch (n.kind) {
      case 'separator':
        return <DropdownMenuSeparator key={key} />
      case 'submenu':
        return (
          <DropdownMenuSub key={key}>
            <DropdownMenuSubTrigger>{n.label}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-[220px]">
              {n.items.map(node)}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )
      case 'native':
        return (
          <DropdownMenuItem key={key} onSelect={() => void runNative(n.role, target.current)}>
            {n.label}
          </DropdownMenuItem>
        )
      case 'item':
        return n.checked === null ? (
          <DropdownMenuItem key={key} onSelect={() => runMenuAction(n.id)}>
            {n.label}
            {n.accel && <DropdownMenuShortcut>{accelText(n.accel, false)}</DropdownMenuShortcut>}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuCheckboxItem
            key={key}
            checked={n.checked}
            onSelect={() => runMenuAction(n.id)}
          >
            {n.label}
          </DropdownMenuCheckboxItem>
        )
    }
  }
  return (
    <DropdownMenu>
      <Tip label={t('appMenu.open')}>
        <DropdownMenuTrigger
          aria-label={t('appMenu.open')}
          onPointerDown={() => (target.current = document.activeElement)}
          onKeyDown={() => (target.current ??= document.activeElement)}
          className="grid h-7 w-7 flex-none place-items-center rounded-md text-muted-foreground outline-none hover:bg-default hover:text-foreground data-[state=open]:bg-default data-[state=open]:text-foreground"
        >
          <MenuIcon aria-hidden size={16} />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent
        align="start"
        className="min-w-[160px]"
        // Edit's items need the field back, not the button.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        {menu.map(node)}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
