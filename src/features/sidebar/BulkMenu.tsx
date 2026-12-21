/** The right-click menu of several selected chats: pin, sleep, archive and delete them all. */
import { useTranslation } from 'react-i18next'
import { ArchiveIcon, MoonIcon, PinIcon, Trash2Icon } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator
} from '../../components/ui/context-menu'
import type { Session, SessionPatch } from '../../lib/api'
import { useApp } from '../../stores/app'
import { useSelection } from './selection'

/** The menu; `onDelete` asks first. */
export function BulkMenu({ chats, onDelete }: { chats: Session[]; onDelete: () => void }) {
  const { t } = useTranslation()
  const app = useApp.getState
  const pinned = chats.every((s) => s.pinned)
  const archived = chats.every((s) => s.archivedAt)
  /** Changes every chat, then ends the selection. */
  const update = (patch: SessionPatch) => {
    chats.forEach((s) => void app().updateSession(s.id, patch))
    useSelection.getState().clear()
  }
  return (
    <ContextMenuContent>
      <ContextMenuLabel>{t('multi.selected', { n: chats.length })}</ContextMenuLabel>
      <ContextMenuItem onSelect={() => update({ pinned: !pinned })}>
        <PinIcon aria-hidden />
        {pinned ? t('chatMenu.unpin') : t('chatMenu.pin')}
      </ContextMenuItem>
      <ContextMenuItem
        onSelect={() => {
          void app().sleep(chats.map((s) => s.id))
          useSelection.getState().clear()
        }}
      >
        <MoonIcon aria-hidden />
        {t('multi.sleep')}
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => update({ archived: !archived })}>
        <ArchiveIcon aria-hidden />
        {archived ? t('chatMenu.unarchive') : t('chatMenu.archive')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem className="text-destructive [&_svg]:text-destructive" onSelect={onDelete}>
        <Trash2Icon aria-hidden />
        {t('multi.delete', { n: chats.length })}
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
