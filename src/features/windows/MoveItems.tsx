/** The rows that send something to another window, for a tab's menu and a chat's (Phase 4 §6.8.1). */
import { useTranslation } from 'react-i18next'
import { AppWindowIcon } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '../../components/ui/context-menu'
import { isMain, MAIN } from '../../lib/windowLabel'
import { useWindows } from '../../stores/windows'

type Props = {
  projectId: string
  /** Whether it can't move now. */
  disabled: boolean
  /** Whether it is all this window has: a new one would only take its place. */
  alone?: boolean
  /** Whether the menu's rows have icons. */
  icon?: boolean
  /** Moves it to the window with this label; null: to a new one. */
  onMove(to: string | null): void
}

/** "Move to new window", and "Move to window ▸" with the open ones that show the same project. */
export function MoveItems({ projectId, disabled, alone, icon, onMove }: Props) {
  const { t } = useTranslation()
  const others = useWindows((s) => s.others)
  // An extra window shows one project, and has no sidebar to change it with.
  const open = Object.entries(others).filter(
    ([label, w]) => label !== MAIN && w.tabs.some((x) => x.projectId === projectId)
  )
  return (
    <>
      <ContextMenuItem disabled={disabled || (alone && !isMain)} onSelect={() => onMove(null)}>
        {icon && <AppWindowIcon aria-hidden />}
        {t('tabs.moveToNewWindow')}
      </ContextMenuItem>
      {(!isMain || open.length > 0) && (
        <ContextMenuSub>
          <ContextMenuSubTrigger disabled={disabled}>
            {icon && <AppWindowIcon aria-hidden />}
            {t('tabs.moveToWindow')}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {!isMain && (
              <ContextMenuItem onSelect={() => onMove(MAIN)}>
                {t('tabs.mainWindow')}
              </ContextMenuItem>
            )}
            {open.map(([label, w]) => (
              <ContextMenuItem key={label} onSelect={() => onMove(label)}>
                <span className="truncate">{w.title}</span>
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
    </>
  )
}
